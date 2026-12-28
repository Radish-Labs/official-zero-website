<?php
declare(strict_types=1);
require __DIR__ . '/marketing-feed.php';

// Tells a page that came from a campaign link where visits, carts and checkouts are counted.
// The other pages of the shop are plain files and cannot know the setting themselves.
$on = zero_marketing_base() !== '';
http_response_code($on ? 200 : 404);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, max-age=0');
header('X-Robots-Tag: noindex, nofollow');
echo json_encode($on ? ['ok' => true, 'collect' => zero_marketing_base() . '/collect'] : ['ok' => false], JSON_UNESCAPED_SLASHES);
