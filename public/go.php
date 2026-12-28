<?php
declare(strict_types=1);
require __DIR__ . '/go-delivery.php';

// Short campaign links: /go/<code> asks Marketing where the link leads and sends the visitor there.
// The target only ever comes from Marketing. Nothing in the visitor's address can change it.

header('Cache-Control: no-store, max-age=0');
header('X-Robots-Tag: noindex, nofollow');
if (zero_marketing_base() === '') {
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    exit('<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Halaman tidak ditemukan</title></head><body><h1>Halaman tidak ditemukan</h1><p><a href="/">ZERO Foods Indonesia</a></p></body></html>');
}

$code = zero_go_code((string) parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH));
$holds = static fn ($answer) => zero_go_target($answer['url'] ?? null) !== null;
$answer = $code === null ? ['status' => 404, 'payload' => []] : zero_marketing_read('/link/' . $code, ZERO_MARKETING_LINK_FRESH, ZERO_MARKETING_LINK_KEEP, holds: $holds);
$link = $answer['payload'];
$target = zero_go_target($link['url'] ?? null);
// While nobody can tell where a link leads, its code still travels along. The order then keeps its campaign.
header('Location: ' . ($target ?? ($answer['status'] === 503 ? '/?mk=' . $code : '/')), true, 302);

$leaves = $target !== null && in_array($link['kind'] ?? '', ['marketplace', 'whatsapp'], true);
$early = str_contains(($_SERVER['HTTP_SEC_PURPOSE'] ?? '') . ($_SERVER['HTTP_PURPOSE'] ?? ''), 'prefetch');
if (!$leaves || $early || ($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET' || zero_go_is_robot((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''))) exit;

// The visitor is already on the way. Counting the handoff happens after that and may fail without a trace.
ignore_user_abort(true);
if (function_exists('litespeed_finish_request')) litespeed_finish_request();
elseif (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
else {
    header('Content-Length: 0');
    header('Connection: close');
    while (ob_get_level() > 0) ob_end_flush();
    flush();
}
zero_marketing_request('/collect', ['events' => [[
    'event' => 'handoff', 'link' => $code, 'page' => zero_go_page((string) ($_SERVER['HTTP_REFERER'] ?? '')),
    'brand' => ($link['brand'] ?? '') === 'zfit' ? 'zfit' : 'zero', 'mark' => bin2hex(random_bytes(12)),
]]]);
