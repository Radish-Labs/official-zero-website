<?php
declare(strict_types=1);
require_once __DIR__ . '/marketing-feed.php';

// Fills the built landing.html with a page from the Marketing app. Marketing
// decides what is published; prices and the cart always come from this shop.

// Only this website's own script files may run on a page from Marketing, whatever the page contains.
const ZERO_LANDING_POLICY = "script-src 'self'; object-src 'none'; base-uri 'self'";

function zero_landing_escape($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/** The page name in /p/<slug>/, or null. "preview" is an address of its own. */
function zero_landing_slug(string $path): ?string
{
    $valid = preg_match('~^/p/([a-z0-9]+(?:-[a-z0-9]+)*)/?$~D', $path, $match) === 1 && strlen($match[1]) <= 120;
    return $valid && $match[1] !== 'preview' ? $match[1] : null;
}

function zero_landing_token($value): ?string
{
    return is_string($value) && preg_match('~^[A-Za-z0-9._\~-]{8,1024}$~D', $value) === 1 ? $value : null;
}

function zero_landing_date($milliseconds): ?string
{
    return is_numeric($milliseconds) && $milliseconds > 0 ? gmdate(DATE_ATOM, (int) ($milliseconds / 1000)) : null;
}

/** What visitors read when there is no page to show. */
function zero_landing_message(int $status, bool $preview): array
{
    if ($preview && $status !== 503) return ['Pratinjau tidak tersedia', 'Tautan ini salah atau sudah kedaluwarsa. Buat tautan baru di aplikasi Marketing.'];
    if ($status === 503) return ['Halaman belum bisa dibuka', 'Silakan coba lagi sebentar lagi. Semua produk tetap bisa dipesan di katalog.'];
    if ($status === 410) return ['Halaman ini sudah berakhir', 'Promo atau informasi di halaman ini sudah tidak berlaku. Produk kami tetap ada di katalog.'];
    return ['Halaman tidak ditemukan', 'Alamatnya mungkin salah ketik atau sudah berubah. Produk kami ada di katalog.'];
}

/**
 * @param array{status:int, page:?array} $result
 * @return array{status:int, robots:string, html:string}
 */
function zero_landing_response(string $template, ?string $slug, array $result, bool $preview = false): array
{
    $page = $result['status'] === 200 && ($slug !== null || $preview) ? $result['page'] : null;
    $status = $page ? 200 : ($slug === null && !$preview ? 404 : ($result['status'] === 200 ? 404 : $result['status']));
    $e = 'zero_landing_escape';
    $seo = is_array($page['seo'] ?? null) ? $page['seo'] : [];
    $lang = ($page['lang'] ?? 'id') === 'en' ? 'en' : 'id';
    $brand = ($page['brand'] ?? '') === 'zfit' ? 'zfit' : 'zero';
    $canonical = ZERO_MARKETING_ORIGIN . '/p/' . ($page && !$preview ? $slug . '/' : '');
    $robots = $page && !$preview && ($seo['index'] ?? false) === true ? 'index, follow, max-image-preview:large' : 'noindex, nofollow, noarchive';
    $image = ZERO_MARKETING_ORIGIN . '/ZERO%20Media/social/facebook.jpg';
    $schema = '';
    if ($page) {
        $title = ($seo['title'] ?? '') ?: ($page['title'] ?? '') . ($brand === 'zfit' ? ' | ZFIT' : ' | ZERO Foods Indonesia');
        $description = ($seo['description'] ?? '') ?: ($page['summary'] ?? '');
        if (preg_match('~^https://~', (string) ($seo['image'] ?? '')) === 1) $image = $seo['image'];
        $body = (string) ($page['html'] ?? '');
        if (!$preview) {
            $schema = "\n" . '<script type="application/ld+json">' . json_encode(array_filter([
                '@context' => 'https://schema.org', '@type' => 'WebPage', 'name' => $title, 'description' => $description, 'url' => $canonical,
                'image' => $image, 'inLanguage' => $lang, 'datePublished' => zero_landing_date($page['published_at'] ?? null),
                'dateModified' => zero_landing_date($page['updated_at'] ?? null),
                'isPartOf' => ['@type' => 'WebSite', 'name' => 'ZERO Foods Indonesia', 'url' => ZERO_MARKETING_ORIGIN . '/'],
            ]), JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR) . '</script>';
        }
    } else {
        [$heading, $description] = zero_landing_message($status, $preview);
        $title = $heading . ' | ZERO Foods Indonesia';
        $body = '<section class="landing-message"><h1>' . $e($heading) . '</h1><p>' . $e($description) . '</p><a class="n-btn primary" href="/catalog/">Lihat Katalog</a></section>';
    }

    $head = '<title>' . $e($title) . "</title>\n";
    foreach (['description' => $description, 'robots' => $robots, 'twitter:card' => 'summary_large_image', 'twitter:title' => $title, 'twitter:description' => $description, 'twitter:image' => $image] as $name => $value) {
        $head .= '<meta name="' . $name . '" content="' . $e($value) . "\">\n";
    }
    foreach (['og:site_name' => 'ZERO Foods Indonesia', 'og:type' => 'website', 'og:title' => $title, 'og:description' => $description, 'og:url' => $canonical, 'og:image' => $image, 'og:locale' => $lang === 'en' ? 'en_ID' : 'id_ID'] as $name => $value) {
        $head .= '<meta property="' . $name . '" content="' . $e($value) . "\">\n";
    }
    // Error pages and previews have no address that search engines should remember.
    if ($page && !$preview) $head .= '<link rel="canonical" href="' . $e($canonical) . '">' . $schema;

    // The brand gives the page its colours, also in a preview.
    $main = ' lang="' . $lang . '"' . ($page ? ' data-mk-brand="' . $brand . '"' : '');
    if ($page && !$preview) {
        // These two let the browser count the visit. A preview and an error page do not have them.
        $main .= ' data-mk-page="landing/' . $e($slug) . '" data-mk-collect="' . $e(zero_marketing_base() . '/collect') . '"';
    }
    $slots = [
        '~<html\b[^>]*>~' => '<html lang="' . $lang . '">',
        '~<!-- ZERO_LANDING_HEAD -->.*?<!-- /ZERO_LANDING_HEAD -->~s' => $head,
        '~<body class="landing-page">~' => '<body class="landing-page' . ($brand === 'zfit' ? ' landing-zfit' : '') . '"' . ($preview ? ' data-mk-preview' : '') . '>',
        '~<!-- ZERO_LANDING_NOTICE -->~' => $preview && $page ? zero_landing_preview_notice() : '',
        '~(<main id="landing-content"[^>]*?) lang="id"~' => null,
        '~<!-- ZERO_LANDING_BODY -->~' => $body,
    ];
    $html = $template;
    foreach ($slots as $pattern => $value) {
        $html = preg_replace_callback($pattern, static fn ($match) => $value ?? $match[1] . $main, (string) $html, 1, $found);
        if ($found !== 1) throw new RuntimeException('Landing template is missing a slot: ' . $pattern);
    }
    return ['status' => $status, 'robots' => $robots, 'html' => $html];
}

function zero_landing_preview_notice(): string
{
    return '<div class="landing-preview" role="status"><strong>Pratinjau</strong><span>Belum terbit. Hanya orang dengan tautan ini yang bisa melihatnya.</span></div>';
}

/** Lists the pages that search engines may show. */
function zero_landing_sitemap(array $pages): string
{
    $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n";
    foreach ($pages as $page) {
        $slug = (string) ($page['slug'] ?? '');
        if (($page['index'] ?? false) !== true || zero_landing_slug('/p/' . $slug . '/') === null) continue;
        $xml .= '  <url><loc>' . ZERO_MARKETING_ORIGIN . '/p/' . $slug . '/</loc>';
        $modified = zero_landing_date($page['updated_at'] ?? null);
        if ($modified !== null && strtotime($modified) <= time()) $xml .= '<lastmod>' . $modified . '</lastmod>';
        $xml .= "</url>\n";
    }
    return $xml . "</urlset>\n";
}

/** Styles and scripts of the built landing page, for an article that uses the same blocks. */
function zero_landing_assets(string $template, string $html): string
{
    preg_match_all('~<(?:link|script)\b[^>]*(?:href|src)="(/assets/[^"]+)"[^>]*>(?:</script>)?~', $template, $tags, PREG_SET_ORDER);
    $missing = array_filter($tags, static fn ($tag) => !str_contains($html, $tag[1]));
    return implode("\n", array_column($missing, 0));
}
