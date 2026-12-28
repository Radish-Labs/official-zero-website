<?php
declare(strict_types=1);
require __DIR__ . '/landing-delivery.php';

// Serves /p/<slug>/ and /p/preview/?token=… . Without MARKETING_URL every address here is a 404.
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/p/', PHP_URL_PATH) ?: '/p/';
$preview = preg_match('~^/p/preview/?$~D', $path) === 1;
$slug = zero_landing_slug($path);
$robots = 'noindex, nofollow, noarchive';
header('Content-Type: text/html; charset=utf-8');
// A page that is taken offline must disappear at once, so nothing between us and the visitor may keep it.
header('Cache-Control: no-store, max-age=0');
// Only this website's own script files may run here, whatever a page contains.
header("Content-Security-Policy: script-src 'self'; object-src 'none'; base-uri 'self'");
// The address of a preview holds a key to an unpublished page. It is not passed on to anybody.
if ($preview) header('Referrer-Policy: no-referrer');
try {
    $result = ['status' => 404, 'page' => null];
    if (zero_marketing_base() !== '') {
        if ($preview && ($token = zero_landing_token($_GET['token'] ?? null)) !== null) {
            // Nothing is kept: a preview always shows what Marketing has right now.
            [$status, $payload] = zero_marketing_request('/preview?token=' . rawurlencode($token));
            $page = $status === 200 && is_array($payload['page'] ?? null) && zero_marketing_is_safe($payload) ? $payload['page'] : null;
            $result = ['status' => $page ? 200 : (in_array($status, [401, 403, 404, 410], true) ? 404 : 503), 'page' => $page];
            if (($page['kind'] ?? '') === 'article') {
                require __DIR__ . '/marketing-articles.php';
                header_remove('Content-Security-Policy');
                header('X-Robots-Tag: ' . $robots);
                echo zero_marketing_article_preview($page);
                exit;
            }
        } elseif ($slug !== null) {
            $result = zero_marketing_page('landing', $slug);
        }
    }
    $template = file_get_contents(__DIR__ . '/landing.html');
    if ($template === false) throw new RuntimeException('Landing template is unavailable.');
    $response = zero_landing_response($template, $slug, $result, $preview);
    http_response_code($response['status']);
    header('X-Robots-Tag: ' . $response['robots']);
    if ($response['status'] === 503) header('Retry-After: 60');
    echo $response['html'];
} catch (Throwable $error) {
    error_log('ZERO landing page: ' . $error->getMessage());
    http_response_code(503);
    header('X-Robots-Tag: ' . $robots);
    header('Retry-After: 60');
    echo '<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Halaman belum bisa dibuka</title></head><body><h1>Halaman belum bisa dibuka</h1><p><a href="/catalog/">Lihat Katalog</a></p></body></html>';
}
