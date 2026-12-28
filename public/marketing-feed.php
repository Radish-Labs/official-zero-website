<?php
declare(strict_types=1);

// The only file that talks to the Marketing app, which publishes landing pages,
// articles and campaign links. Nothing here makes a request until MARKETING_URL
// is set. The setting and the cache are explained in docs/MARKETING-INTEGRATION.md.
const ZERO_MARKETING_ORIGIN = 'https://zerofoods.id';
const ZERO_MARKETING_TIMEOUT = 3;
const ZERO_MARKETING_FRESH = 60;
const ZERO_MARKETING_KEEP = 7 * 86400;
const ZERO_MARKETING_LINK_FRESH = 300;
const ZERO_MARKETING_LINK_KEEP = 30 * 86400;
// After a timeout nobody waits for Marketing again for this many seconds.
const ZERO_MARKETING_PAUSE = 10;
// And for this many seconds, a visitor who can see a copy waits for one second at most.
const ZERO_MARKETING_HURRY = 300;
const ZERO_MARKETING_MAX_BYTES = 4 * 1024 * 1024;

/** The private folder next to the web root. A release replaces the web root, never this folder. */
function zero_marketing_folders(): array
{
    // The web root as the server names it comes first, because __DIR__ may point into a release folder.
    $roots = array_filter([(string) ($_SERVER['DOCUMENT_ROOT'] ?? ''), __DIR__]);
    return array_values(array_unique(array_map(static fn ($root) => dirname($root) . '/zero-marketing', $roots)));
}

/** A clean https address, or '' when it cannot be used. Plain http works for a test server on this machine only. */
function zero_marketing_address(string $url): string
{
    $parts = parse_url(trim($url)) ?: [];
    $scheme = strtolower($parts['scheme'] ?? '');
    $host = strtolower($parts['host'] ?? '');
    $secure = $scheme === 'https' || ($scheme === 'http' && in_array($host, ['127.0.0.1', 'localhost'], true));
    if (!$secure || $host === '' || isset($parts['user']) || isset($parts['query']) || isset($parts['fragment'])) return '';
    return $scheme . '://' . $host . (isset($parts['port']) ? ':' . $parts['port'] : '') . rtrim($parts['path'] ?? '', '/');
}

/** The feed for this website, or '' while Marketing is switched off. */
function zero_marketing_base(): string
{
    static $base = null;
    if ($base !== null) return $base;
    $url = null;
    foreach (zero_marketing_folders() as $folder) {
        if (!is_file($folder . '/config.php')) continue;
        // The file decides as soon as it exists, so an empty value there is a sure way to switch off.
        $url = '';
        // PHP can keep the old file in its memory for a while, but switching off has to work at once.
        if (time() - (int) @filemtime($folder . '/config.php') < 300 && function_exists('opcache_invalidate')) @opcache_invalidate($folder . '/config.php', true);
        ob_start();
        try {
            $settings = require $folder . '/config.php';
            if (is_array($settings)) $url = trim((string) ($settings['MARKETING_URL'] ?? ''));
        } catch (Throwable $error) {
            error_log('ZERO marketing settings: ' . $error->getMessage());
        } finally {
            ob_end_clean();
        }
        break;
    }
    $url ??= trim((string) getenv('MARKETING_URL'));
    $address = zero_marketing_address($url);
    if ($url !== '' && $address === '') error_log('ZERO marketing settings: MARKETING_URL must be an https:// address.');
    return $base = $address === '' ? '' : $address . '/api/site/zero';
}

/** The address of this website. A copy on a test address names itself, so its visits never mix with those of the live shop. */
function zero_marketing_origin(): string
{
    $host = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
    $valid = preg_match('~^[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$~D', $host) === 1;
    if (!$valid || in_array($host, ['zerofoods.id', 'www.zerofoods.id'], true)) return ZERO_MARKETING_ORIGIN;
    return (preg_match('~^(?:localhost|127\.0\.0\.1)(?::|$)~D', $host) === 1 ? 'http://' : 'https://') . $host;
}

/** @return array{0:int, 1:?array} the HTTP status (0: no answer) and the JSON answer */
function zero_marketing_request(string $path, ?array $body = null, int $seconds = ZERO_MARKETING_TIMEOUT): array
{
    if (zero_marketing_base() === '') return [0, null];
    // Callers build $path from checked values. A visitor never chooses the address.
    $url = zero_marketing_base() . $path;
    $headers = ['Accept: application/json', 'User-Agent: ZERO-Storefront/1.0'];
    if ($body !== null) array_push($headers, 'Content-Type: text/plain;charset=UTF-8', 'Origin: ' . zero_marketing_origin());
    if (function_exists('curl_init')) {
        $curl = curl_init($url);
        $answer = '';
        curl_setopt_array($curl, [
            // No page is this large. PHP would run out of memory, and the visitor would not even see the copy.
            CURLOPT_WRITEFUNCTION => static function ($curl, string $part) use (&$answer): int {
                $answer .= $part;
                return strlen($answer) > ZERO_MARKETING_MAX_BYTES ? 0 : strlen($part);
            },
            CURLOPT_FOLLOWLOCATION => false, CURLOPT_NOSIGNAL => true,
            CURLOPT_CONNECTTIMEOUT => 2, CURLOPT_TIMEOUT => $seconds, CURLOPT_HTTPHEADER => $headers,
        ] + ($body === null ? [] : [CURLOPT_POSTFIELDS => json_encode($body)]));
        $status = curl_exec($curl) === false ? 0 : (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    } else {
        $answer = @file_get_contents($url, false, stream_context_create(['http' => [
            'method' => $body === null ? 'GET' : 'POST', 'timeout' => $seconds, 'ignore_errors' => true,
            'follow_location' => 0, 'header' => implode("\r\n", $headers), 'content' => $body === null ? '' : json_encode($body),
        ]]), 0, ZERO_MARKETING_MAX_BYTES + 1);
        $lines = function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : ($http_response_header ?? []);
        $usable = $answer !== false && strlen($answer) <= ZERO_MARKETING_MAX_BYTES;
        $status = $usable && preg_match('~^HTTP/\S+ (\d{3})~', $lines[0] ?? '', $match) === 1 ? (int) $match[1] : 0;
    }
    $data = $status > 0 && is_string($answer) ? json_decode($answer, true) : null;
    return [$status, is_array($data) ? $data : null];
}

/** Where copies are kept: the private folder, or a folder of our own in the system temp folder. '' means no cache. */
function zero_marketing_cache(): string
{
    static $folder = null;
    if ($folder !== null) return $folder;
    $choices = array_map(static fn ($private) => $private . '/cache', zero_marketing_folders());
    $choices[] = sys_get_temp_dir() . '/zero-marketing-' . substr(hash('sha256', __DIR__), 0, 16);
    foreach ($choices as $choice) {
        if (!is_dir($choice)) @mkdir($choice, 0700, true);
        // The temp folder can be shared with other accounts. Only trust a folder that belongs to us.
        $ours = !function_exists('posix_geteuid') || @fileowner($choice) === posix_geteuid();
        if (is_dir($choice) && is_writable($choice) && $ours) return $folder = $choice;
    }
    error_log('ZERO marketing cache: no folder can be written, every view asks Marketing.');
    return $folder = '';
}

function zero_marketing_load(string $file): ?array
{
    $saved = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;
    return is_array($saved) && isset($saved['at'], $saved['checked'], $saved['status'], $saved['payload']) ? $saved : null;
}

function zero_marketing_save(string $file, array $record): void
{
    $draft = $file . '.' . bin2hex(random_bytes(6));
    if (@file_put_contents($draft, json_encode($record, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE)) !== false) @rename($draft, $file);
    if (random_int(1, 200) !== 1) return;
    foreach (glob(dirname($file) . '/*') ?: [] as $old) {
        if (@filemtime($old) < time() - ZERO_MARKETING_LINK_KEEP) @unlink($old);
    }
}

/**
 * One answer of Marketing. Fresh copies are used without asking, and the last good copy covers an outage.
 * Status 200: payload is good. 404 and 410: Marketing says it is not there. 503: no answer and no copy.
 *
 * @param ?callable $holds tells whether an answer holds what was asked for. Anything else never replaces a good copy.
 * @return array{status:int, payload:array}
 */
function zero_marketing_read(string $path, int $fresh = ZERO_MARKETING_FRESH, int $keep = ZERO_MARKETING_KEEP, ?callable $request = null, ?string $folder = null, ?callable $holds = null): array
{
    $folder ??= zero_marketing_cache();
    $file = $folder === '' ? '' : $folder . '/' . hash('sha256', zero_marketing_base() . $path) . '.json';
    $saved = $file === '' ? null : zero_marketing_load($file);
    $since = $saved ? time() - $saved['checked'] : -1;
    if ($saved && $since >= 0 && $since < $fresh) return $saved;

    $copy = $saved && time() - $saved['at'] < $keep ? $saved : null;
    $down = ['status' => 503, 'payload' => []];
    $within = static fn (string $name, int $seconds): bool => $folder !== '' && time() - (int) @filemtime($folder . '/' . $name) < $seconds;
    if ($within('pause', ZERO_MARKETING_PAUSE)) return $copy ?? $down;
    // Marketing could just be slow, so once in a while somebody gives it the full time again.
    $seconds = $copy && $within('hurry', ZERO_MARKETING_HURRY) ? 1 : ZERO_MARKETING_TIMEOUT;

    // One visitor asks for a newer version, everybody else gets the copy at once.
    $lock = $copy ? @fopen($file, 'r') : false;
    if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) return $copy;

    $asked = microtime(true);
    [$status, $payload] = ($request ?? 'zero_marketing_request')($path, null, $seconds);
    if ($status !== 0 && $seconds === 1) @unlink($folder . '/hurry');
    $good = $status === 200 ? zero_marketing_usable($payload, $holds) : null;
    if ($good !== null) {
        $result = ['status' => 200, 'payload' => $good];
        if ($file !== '') zero_marketing_save($file, ['at' => time(), 'checked' => time()] + $result);
        return $result;
    }
    $gone = $status === 410 && ($payload['gone'] ?? false) === true;
    if ($gone || ($status === 404 && ($payload['ok'] ?? null) === false)) {
        // Taken offline: the copy goes at once and cannot come back during an outage.
        $result = ['status' => $status, 'payload' => []];
        if ($saved) zero_marketing_save($file, ['at' => time(), 'checked' => time()] + $result);
        return $result;
    }
    $refused = $status === 200 && ($payload['ok'] ?? false) === true;
    error_log('ZERO marketing feed: ' . ($refused ? 'refused a page with code or an answer to something else' : ($status === 0 ? 'no answer' : 'unexpected answer ' . $status)) . ' for ' . strtok($path, '?'));
    // A refused connection costs no time (Marketing may just be starting), so only a slow failure makes a pause.
    if ($status === 0 && $folder !== '' && microtime(true) - $asked >= 0.9) {
        @touch($folder . '/pause');
        if ($seconds > 1) @touch($folder . '/hurry');
    }
    if ($copy) zero_marketing_save($file, ['checked' => time()] + $copy);
    return $copy ?? $down;
}

/**
 * The answer when it holds what was asked for, otherwise null. Marketing cleans its pages before it publishes them.
 * This second look only lets the building blocks of a page through, and refuses a page with code in it.
 */
function zero_marketing_usable(?array $payload, ?callable $holds = null): ?array
{
    if (($payload['ok'] ?? false) !== true || ($holds !== null && !$holds($payload))) return null;
    if (!is_string($payload['page']['html'] ?? null)) return $payload;
    require_once __DIR__ . '/marketing-clean.php';
    $html = zero_marketing_clean($payload['page']['html']);
    if ($html === null) return null;
    $payload['page']['html'] = $html;
    return $payload;
}

/** One published page or article, or the reason why there is none. */
function zero_marketing_page(string $kind, string $slug): array
{
    $holds = static fn ($answer) => ($answer['page']['kind'] ?? '') === $kind && ($answer['page']['slug'] ?? '') === $slug && is_string($answer['page']['html'] ?? null);
    $result = zero_marketing_read('/page?kind=' . $kind . '&slug=' . rawurlencode($slug), holds: $holds);
    return ['status' => $result['status'], 'page' => $result['status'] === 200 ? $result['payload']['page'] : null];
}

/** @return array{status:int, pages:array} every published page or article, newest first, without its text */
function zero_marketing_pages(string $kind): array
{
    $result = zero_marketing_read('/pages?kind=' . $kind, holds: static fn ($answer) => is_array($answer['pages'] ?? null));
    $pages = array_filter($result['payload']['pages'] ?? [], static fn ($page) => is_array($page) && ($page['kind'] ?? '') === $kind);
    return ['status' => $result['status'], 'pages' => array_values($pages)];
}
