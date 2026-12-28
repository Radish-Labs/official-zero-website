<?php
declare(strict_types=1);
// Cache rules, link targets and page rendering of the Marketing connection. Nothing here uses the network.
require dirname(__DIR__) . '/public/marketing-articles.php';
require dirname(__DIR__) . '/public/marketing-clean.php';
require dirname(__DIR__) . '/public/go-delivery.php';

set_error_handler(static function ($severity, $message, $file, $line): bool {
    if ((error_reporting() & $severity) === 0) return true;
    throw new ErrorException($message, 0, $severity, $file, $line);
});
// The code under test logs every outage. That is expected here.
ini_set('error_log', '/dev/null');
set_exception_handler(static function (Throwable $error): void {
    fwrite(STDERR, $error->getMessage() . ' (' . basename($error->getFile()) . ':' . $error->getLine() . ")\n" . $error->getTraceAsString() . "\n");
    exit(1);
});

function check(bool $condition, string $message): void
{
    if (!$condition) throw new RuntimeException($message);
}

$work = sys_get_temp_dir() . '/zero-marketing-test-' . bin2hex(random_bytes(6));
mkdir($work . '/public_html', 0700, true);
register_shutdown_function(static fn () => exec('rm -rf ' . escapeshellarg($work)));

// 1. The setting: one private file next to the web root, or the environment. The file decides as soon as it exists.
copy(dirname(__DIR__) . '/public/marketing-feed.php', $work . '/public_html/marketing-feed.php');
$base = static function (?string $file, string $environment = '') use ($work): string {
    exec('rm -rf ' . escapeshellarg($work . '/zero-marketing'));
    if ($file !== null) {
        mkdir($work . '/zero-marketing');
        file_put_contents($work . '/zero-marketing/config.php', $file);
    }
    $code = 'ini_set("error_log", "/dev/null"); require ' . var_export($work . '/public_html/marketing-feed.php', true) . '; echo zero_marketing_base();';
    return (string) shell_exec('MARKETING_URL=' . escapeshellarg($environment) . ' ' . escapeshellarg(PHP_BINARY) . ' -r ' . escapeshellarg($code));
};
$setting = static fn (string $url): string => '<?php return ' . var_export(['MARKETING_URL' => $url], true) . ';';
check($base(null) === '', 'Without a setting Marketing is off.');
check($base($setting('https://marketing.example.test/')) === 'https://marketing.example.test/api/site/zero', 'The file switches Marketing on.');
check($base(null, 'https://marketing.example.test') === 'https://marketing.example.test/api/site/zero', 'The environment works too.');
check($base($setting(''), 'https://marketing.example.test') === '', 'An empty value in the file always switches off.');
foreach (['http://marketing.example.test', 'marketing.example.test', 'ftp://marketing.example.test', 'https://user:pass@marketing.example.test', 'https://', 'https://marketing.example.test/?a=1', 'javascript:alert(1)'] as $wrong) {
    check($base($setting($wrong)) === '', 'Not a safe address: ' . $wrong);
}
foreach (['<?php syntax error', '<?php return "text";', '<?php throw new Exception("x");', ''] as $broken) {
    check($base($broken, 'https://marketing.example.test') === '', 'A broken settings file switches off quietly.');
}

// 2. The cache: fresh for a minute, the last good copy for 7 days, and nothing after "taken offline".
$cache = $work . '/cache';
mkdir($cache);
$calls = 0;
$answer = [200, ['ok' => true, 'page' => ['html' => 'one']]];
$wait = 0;
$request = static function () use (&$answer, &$calls, &$wait): array {
    $calls++;
    usleep($wait);
    return $answer;
};
$read = static fn (string $path = '/page?slug=a') => zero_marketing_read($path, 60, 7 * 86400, $request, $cache);
$text = static fn (array $result): string => $result['payload']['page']['html'] ?? '';
$age = static function (int $checked, int $good) use ($cache): void {
    foreach (glob($cache . '/*.json') as $file) {
        file_put_contents($file, json_encode(['checked' => time() - $checked, 'at' => time() - $good] + json_decode(file_get_contents($file), true)));
    }
    @unlink($cache . '/pause');
};
check($text($read()) === 'one' && $calls === 1, 'The first view asks Marketing.');
$answer = [200, ['ok' => true, 'page' => ['html' => 'two']]];
check($text($read()) === 'one' && $calls === 1, 'A fresh copy is used without asking.');
$age(61, 61);
check($text($read()) === 'two' && $calls === 2, 'After a minute the new version appears.');
foreach ([[0, null], [500, null], [502, null], [404, null], [410, null], [200, null], [200, ['ok' => false]], [403, ['ok' => false]], [302, null]] as $trouble) {
    $answer = $trouble;
    $age(61, 6 * 86400);
    check($text($read()) === 'two', 'The last good copy covers answer ' . $trouble[0] . '.');
}
$answer = [200, ['ok' => true, 'page' => ['html' => '<p onclick="x()">three</p>']]];
$age(61, 61);
check($text($read()) === 'two', 'A page that could run code never replaces the good copy.');
$answer = [0, null];
$age(61, 61);
$before = $calls;
check($text($read()) === 'two' && $read('/page?slug=other')['status'] === 503 && $read('/page?slug=other')['status'] === 503 && $calls === $before + 3, 'A refused connection costs no time, so the next visitor asks again.');
$wait = 1050000;
$age(61, 61);
$before = $calls;
check($text($read()) === 'two' && $text($read('/page?slug=a')) === 'two' && $read('/page?slug=other')['status'] === 503 && $calls === $before + 1, 'After a timeout nobody waits again for a while.');
$wait = 0;
$age(61, 7 * 86400 + 1);
check($read()['status'] === 503, 'After 7 days the old copy is too old.');
$answer = [200, ['ok' => true, 'page' => ['html' => 'four']]];
$age(61, 7 * 86400 + 1);
check($text($read()) === 'four', 'It comes back when Marketing is back.');
$answer = [410, ['ok' => false, 'gone' => true]];
$age(61, 61);
check($read()['status'] === 410 && $read()['payload'] === [], 'Taken offline: the copy goes at once.');
$answer = [0, null];
$age(61, 61);
check($read()['status'] === 410 && $read()['payload'] === [], 'An outage does not bring it back.');
$files = count(glob($cache . '/*.json'));
$answer = [404, ['ok' => false]];
@unlink($cache . '/pause');
check($read('/page?slug=unknown')['status'] === 404 && count(glob($cache . '/*.json')) === $files, 'Unknown addresses leave no files behind.');
$answer = [200, ['ok' => true, 'url' => 'https://example.test']];
check(zero_marketing_read('/link/abc', 300, 30 * 86400, $request, '')['status'] === 200, 'It also works without a cache folder.');
// Someone else is already asking for the newer version: this visitor gets the copy without waiting.
$answer = [200, ['ok' => true, 'page' => ['html' => 'five']]];
check($text($read('/page?slug=busy')) === 'five', 'A copy to wait for.');
$age(61, 61);
$busy = fopen($cache . '/' . hash('sha256', zero_marketing_base() . '/page?slug=busy') . '.json', 'r');
flock($busy, LOCK_EX);
$before = $calls;
check($text($read('/page?slug=busy')) === 'five' && $calls === $before, 'Only one visitor asks at a time.');
fclose($busy);

// An answer without what was asked for is no news about it.
$holds = static fn (array $payload): bool => is_string($payload['page']['html'] ?? null);
$ask = static fn () => zero_marketing_read('/page?slug=five', 60, 7 * 86400, $request, $cache, $holds);
check($text($ask()) === 'five', 'A page, as asked for.');
foreach ([['ok' => true], ['ok' => true, 'page' => null], ['ok' => true, 'page' => 'five'], ['ok' => true, 'page' => ['slug' => 'five']], ['ok' => true, 'pages' => []]] as $nonsense) {
    $answer = [200, $nonsense];
    $age(61, 61);
    check($text($ask()) === 'five', 'The good copy stays: ' . json_encode($nonsense));
}
// While Marketing hangs, a visitor who can see a copy waits for a moment at most. After five minutes somebody gives it the full time again.
$waits = [];
$hanging = static function (string $path, ?array $body, int $seconds) use (&$answer, &$waits, &$wait): array {
    $waits[] = $seconds;
    usleep($wait);
    return $answer;
};
$visit = static function (string $path = '/page?slug=five') use ($age, $hanging, $cache): int {
    $age(61, 61);
    return zero_marketing_read($path, 60, 7 * 86400, $hanging, $cache)['status'];
};
$answer = [0, null];
$wait = 1050000;
check($visit() === 200 && $visit() === 200 && zero_marketing_read('/page?slug=busy', 60, 7 * 86400, $hanging, $cache)['status'] === 200 && $waits === [3, 1], 'One visitor waits, then one for a second, and then nobody for a while: ' . json_encode($waits));
check($visit('/page?slug=never-seen') === 503 && $waits === [3, 1, 3], 'Without a copy there is nothing better to do than to wait.');
touch($cache . '/hurry', time() - 301);
clearstatcache();
check($visit() === 200 && $visit() === 200 && $waits === [3, 1, 3, 3, 1], 'After five minutes a slow Marketing gets the full time again: ' . json_encode($waits));
$wait = 0;
$answer = [200, ['ok' => true, 'page' => ['html' => 'six']]];
check($visit() === 200 && $visit() === 200 && $waits === [3, 1, 3, 3, 1, 1, 3], 'The first answer ends the hurry: ' . json_encode($waits));

foreach (['<script>x</script>', '<SCRIPT src=x>', '<img src=x onerror=alert(1)>', '<img/onerror=alert(1) src=x>', '<a href="javascript:x()">', '<a href="java&#115;cript:x()">', "<a href=\"java\nscript:x()\">", '<iframe srcdoc="x">', '<base href="//x">', '<meta http-equiv="refresh">', '<object data=x>', '<embed src=x>',
    // Broken quotes that hide a handler from a quick look, but not from a browser.
    '<a/title="x b="onclick=alert(1) c="">x</a>', '<a x= y="z onclick=alert(1) w="">x</a>', "<img src=x' onerror=alert(1) title='>", '<textarea><a title="</textarea><img src=x onerror=alert(1)>">',
    // A bracket inside an attribute ends the tag for a quick look, but not for a browser.
    '<img src="/x" alt=">" onerror="x()">', '<iframe title="x"srcdoc="y"></iframe>', '<details title=">" open ontoggle="x()"></details>', '<p title="<" onclick="x()">x</p>'] as $unsafe) {
    check(zero_marketing_clean($unsafe) === null, 'Unsafe: ' . $unsafe);
}
foreach (['<p>Satu kali on = nyala</p>', '<a href="/go/k7m2qd" data-mk-handoff="shopee">Beli</a>', '<iframe src="https://www.youtube-nocookie.com/embed/tuang123" title="Resep online" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>', '<p>Deskripsi: metabolisme &amp; objek</p>',
    '<section class="mk-image"><img src="https://example.test/a.jpg" alt="Gratis ongkir = hemat" loading="lazy"></section>', '<p>Belanja "online" = mudah</p>',
    '<p>Matikan javascript: di browser, lalu ketik srcdoc= atau onclick= di kolom.</p>', '<p title="javascript: apa itu?">Kopi &lt;script&gt;</p>',
    '<div class="mk-products" data-mk-products="syrup,drops"><h2>Pilih</h2></div><p><a class="mk-button" data-mk-buy="syrup" href="#produk">Beli</a></p>',
    str_repeat('<p class="mk-text">Kopi "tanpa gula" <a href="/catalog/" title="online = mudah">katalog</a></p>' . "\n", 4000)] as $safe) {
    check(zero_marketing_clean($safe) === $safe, 'Safe, and nothing is changed: ' . $safe);
}
// Everything else that has no business next to our order form is left out. The text stays.
foreach (['<p>Halo<form action="https://evil.test"><input name="kartu"></form></p>' => '<p>Halo</p>', '<style>body{display:none}</style><p style="position:fixed">Halo</p>' => '<p>Halo</p>',
    '<iframe src="https://evil.test/embed/abcdef"></iframe><p>Halo</p>' => '<p>Halo</p>', '<input name="kartu"><button>Bayar</button>' => 'Bayar', '<svg><a href="/x">x</a></svg><link rel="stylesheet" href="https://evil.test/x.css">' => '',
    '<a href="//evil.test">satu</a><a href="http://evil.test">dua</a><a href="https://evil.test" ping="https://evil.test">tiga</a>' => '<a>satu</a><a>dua</a><a href="https://evil.test" rel="noopener">tiga</a>',
    '<img src="http://evil.test/a.jpg"><img alt="kosong"><div data-mk-page="landing/x" data-mk-collect="https://evil.test">Halo</div><!-- catatan -->' => '<div>Halo</div>',
    // With this id, the shop would send the name and the address of a customer to a foreign server.
    '<a id="ZERO_ORDER_API_URL" href="https://evil.test/">Halo</a>' => '<a href="https://evil.test/" rel="noopener">Halo</a>'] as $odd => $rest) {
    check(zero_marketing_clean($odd) === $rest, 'Left out: ' . $odd . ' gives ' . zero_marketing_clean($odd));
}

// 3. Short links only lead to safe https addresses.
check(zero_go_code('/go/k7m2qd') === 'k7m2qd' && zero_go_code('/go/K7M2QD/') === 'k7m2qd', 'Codes work with capitals and a slash at the end.');
foreach (['/go/', '/go/k7m2q', '/go/k7m2qdd', '/go/k7m2q0', '/go/k7m2ql', '/go/k7m2qd/x', "/go/k7m2qd\n", '/go/https://evil.test'] as $path) {
    check(zero_go_code($path) === null, 'No code: ' . $path);
}
foreach (['https://shopee.co.id/x?a=1&b=2', 'https://wa.me/6285842833973?text=Halo%20ZERO', 'https://zerofoods.id/p/kopi/?mk=k7m2qd'] as $url) {
    check(zero_go_target($url) === $url, 'Allowed: ' . $url);
}
foreach ([null, '', 'http://shopee.co.id/', 'javascript:alert(1)', '//evil.test', '/catalog/', 'https:evil.test', 'https://', 'https://user@evil.test/', 'https://zerofoods.id\\@evil.test/', "https://a.test/\r\nSet-Cookie: x=1", 'https://a.test/ b', 'https://localhost/', 'https://zerofoods.id/go/k7m2qd', 'https://www.zerofoods.id/go'] as $url) {
    check(zero_go_target($url) === null, 'Refused: ' . var_export($url, true));
}
check(zero_go_page('https://zerofoods.id/p/kopi-tanpa-gula/?mk=a') === 'landing/kopi-tanpa-gula' && zero_go_page('https://evil.test/p/kopi/') === '' && zero_go_page('https://zerofoods.id/p/preview/?token=x') === '', 'Only our own pages are named.');
check(zero_go_page('https://zerofoods.id/articles/healthy-eating/es-kopi-susu/') === 'article/es-kopi-susu' && zero_go_page('https://zerofoods.id/articles/healthy-eating/') === '', 'An article is named too.');
// A copy of this website on another address names itself. A strange host name changes nothing.
foreach (['zerofoods.id' => 'https://zerofoods.id', 'www.zerofoods.id' => 'https://zerofoods.id', 'staging.zerofoods.id' => 'https://staging.zerofoods.id', 'localhost:4351' => 'http://localhost:4351', "a b\r\nX: 1" => 'https://zerofoods.id', '' => 'https://zerofoods.id'] as $host => $origin) {
    $_SERVER['HTTP_HOST'] = $host;
    check(zero_marketing_origin() === $origin, 'Origin on ' . json_encode($host));
    $local = $host === 'localhost:4351';
    check((zero_go_target('http://localhost:4351/p/kopi/?mk=k7m2qd') !== null) === $local, 'Plain http only leads to this website on the same computer: ' . json_encode($host));
    check(zero_go_target('http://localhost:4351/go/k7m2qd') === null && zero_go_target('http://localhost:9/') === null && zero_go_target('http://evil.test/') === null, 'Still refused on ' . json_encode($host));
    check(zero_go_page('http://localhost:4351/p/kopi/') === ($local ? 'landing/kopi' : ''), 'The page is only named by its own website: ' . json_encode($host));
}
unset($_SERVER['HTTP_HOST']);
check(zero_go_is_robot('facebookexternalhit/1.1') && zero_go_is_robot('') && !zero_go_is_robot('Mozilla/5.0 (Linux; Android 14; CUBOT P80) Chrome/130 Mobile Safari/537.36') && !zero_go_is_robot('Mozilla/5.0 (iPhone) AppleWebKit Instagram 300.0'), 'Robots are told apart from people.');

// 4. Landing pages.
$template = file_get_contents(dirname(__DIR__) . '/landing.html');
$document = static function (string $html): DOMXPath {
    $dom = new DOMDocument();
    libxml_use_internal_errors(true);
    $dom->loadHTML('<?xml encoding="utf-8" ?>' . $html);
    libxml_clear_errors();
    return new DOMXPath($dom);
};
foreach (['/p/kopi-tanpa-gula/' => 'kopi-tanpa-gula', '/p/a' => 'a', '/p/' => null, '/p/preview/' => null, '/p/Kopi/' => null, '/p/a--b/' => null, '/p/a/b/' => null, '/p/../x' => null, "/p/a\n" => null, '/p/' . str_repeat('a', 121) . '/' => null] as $path => $slug) {
    check(zero_landing_slug($path) === $slug, 'Page name in ' . trim($path));
}
$page = [
    'kind' => 'landing', 'slug' => 'kopi', 'brand' => 'zero', 'lang' => 'id', 'title' => 'Kopi & "teh" $1', 'summary' => 'Ringkasan </title><b>',
    'seo' => ['title' => '', 'description' => '', 'image' => 'https://marketing.example.test/a.jpg', 'index' => true],
    'html' => '<section class="mk-text"><h1>Harga $1 \\1 dan é</h1></section>', 'published_at' => 1766199600000, 'updated_at' => 1766700000000,
];
$result = zero_landing_response($template, 'kopi', ['status' => 200, 'page' => $page]);
$doc = $document($result['html']);
check($result['status'] === 200 && $result['robots'] === 'index, follow, max-image-preview:large', 'A page for search engines.');
check($doc->evaluate('string(//title)') === 'Kopi & "teh" $1 | ZERO Foods Indonesia', 'The title is escaped and not changed.');
check($doc->evaluate('string(//meta[@name="description"]/@content)') === 'Ringkasan </title><b>', 'So is the description.');
check($doc->evaluate('string(//link[@rel="canonical"]/@href)') === 'https://zerofoods.id/p/kopi/', 'The address of the page.');
check($doc->evaluate('string(//meta[@property="og:image"]/@content)') === 'https://marketing.example.test/a.jpg', 'The picture for social media.');
check($doc->evaluate('string(//main//h1)') === 'Harga $1 \\1 dan é', 'The text arrives as it was written.');
check($doc->evaluate('string(//main/@data-mk-page)') === 'landing/kopi' && $doc->evaluate('string(//main/@data-mk-brand)') === 'zero', 'The page can be counted.');
$schema = json_decode($doc->evaluate('string(//script[@type="application/ld+json"])'), true, 512, JSON_THROW_ON_ERROR);
check($schema['@type'] === 'WebPage' && $schema['url'] === 'https://zerofoods.id/p/kopi/' && $schema['datePublished'] === '2025-12-20T03:00:00+00:00', 'Structured data.');
check(!str_contains($template, 'onload=') && !preg_match('~<script(?![^>]*\bsrc=)~', $template), 'The template has no inline scripts, so the security header can refuse them.');

$zfit = zero_landing_response($template, 'serat', ['status' => 200, 'page' => ['brand' => 'zfit', 'lang' => 'en', 'seo' => ['index' => false, 'title' => 'Fiber', 'image' => 'http://x.test/a.jpg']] + $page]);
check(str_contains($zfit['html'], '<body class="landing-page landing-zfit">') && str_contains($zfit['html'], '<html lang="en">') && $zfit['robots'] === 'noindex, nofollow, noarchive' && !str_contains($zfit['html'], 'http://x.test'), 'ZFIT has its own look, and a hidden page stays hidden.');

$preview = zero_landing_response($template, null, ['status' => 200, 'page' => $page], true);
check($preview['status'] === 200 && str_starts_with($preview['robots'], 'noindex') && str_contains($preview['html'], 'data-mk-preview') && str_contains($preview['html'], 'Pratinjau'), 'A preview says that it is one.');
check(!str_contains($preview['html'], 'data-mk-collect') && !str_contains($preview['html'], 'rel="canonical"') && !str_contains($preview['html'], 'ld+json'), 'A preview is neither counted nor offered to search engines.');
$preview = zero_landing_response($template, null, ['status' => 200, 'page' => ['brand' => 'zfit'] + $page], true);
check(preg_match('~<main[^>]* data-mk-brand="zfit"~', $preview['html']) === 1 && !str_contains($preview['html'], 'data-mk-page'), 'A preview has the colours of its brand, and still does not count.');
foreach ([404, 410, 503] as $status) {
    $missing = zero_landing_response($template, 'kopi', ['status' => $status, 'page' => null]);
    check($missing['status'] === $status && str_starts_with($missing['robots'], 'noindex') && str_contains($missing['html'], 'href="/catalog/"') && !str_contains($missing['html'], 'data-mk-collect'), 'Status ' . $status . ' has a page that helps.');
}
check(zero_landing_response($template, null, ['status' => 200, 'page' => $page])['status'] === 404, 'A wrong address is never a page.');
$sitemap = simplexml_load_string(zero_landing_sitemap([['slug' => 'kopi', 'index' => true, 'updated_at' => 1766700000000], ['slug' => 'serat', 'index' => false], ['slug' => 'Salah', 'index' => true]]));
check(count($sitemap->url) === 1 && (string) $sitemap->url[0]->loc === 'https://zerofoods.id/p/kopi/' && (string) $sitemap->url[0]->lastmod === '2025-12-25T22:00:00+00:00', 'The sitemap lists what search engines may show.');

echo "Marketing delivery regression checks passed.\n";
