<?php
declare(strict_types=1);
require __DIR__ . '/landing-delivery.php';

// /sitemap-landing.xml lists the landing pages that search engines may show.
// /sitemap.xml stays the built file; the line for landing pages is added only while Marketing is switched on.
header('Cache-Control: no-store, max-age=0');
$on = zero_marketing_base() !== '';
if (parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH) === '/sitemap.xml') {
    $index = file_get_contents(__DIR__ . '/sitemap.xml');
    $line = "  <sitemap>\n    <loc>" . ZERO_MARKETING_ORIGIN . "/sitemap-landing.xml</loc>\n  </sitemap>\n";
    header('Content-Type: application/xml; charset=utf-8');
    exit($on ? str_replace('</sitemapindex>', $line . '</sitemapindex>', (string) $index) : $index);
}
$result = $on ? zero_marketing_pages('landing') : ['status' => 404, 'pages' => []];
if ($result['status'] !== 200) {
    http_response_code($result['status'] === 503 ? 503 : 404);
    header('Content-Type: text/plain; charset=utf-8');
    if ($result['status'] === 503) header('Retry-After: 60');
    exit($result['status'] === 503 ? 'The landing page sitemap is temporarily unavailable. Please retry shortly.' : 'Not found.');
}
header('Content-Type: application/xml; charset=utf-8');
echo zero_landing_sitemap($result['pages']);
