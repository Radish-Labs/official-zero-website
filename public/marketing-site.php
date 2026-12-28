<?php
declare(strict_types=1);
require __DIR__ . '/marketing-feed.php';

// Tells the pages of the shop where visits, carts and checkouts are counted. They are plain files and
// cannot know the setting themselves, so every browser tab asks once. "Off" is a normal answer and no 404:
// an error would stand in the console of every visitor.
$on = zero_marketing_base() !== '';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: ' . ($on ? 'no-store, max-age=0' : 'private, max-age=300'));
header('X-Robots-Tag: noindex, nofollow');
echo json_encode($on ? ['ok' => true, 'collect' => zero_marketing_base() . '/collect'] : ['ok' => false], JSON_UNESCAPED_SLASHES);
