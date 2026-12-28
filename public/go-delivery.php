<?php
declare(strict_types=1);
require_once __DIR__ . '/marketing-feed.php';

// The rules behind the short campaign links of go.php.

function zero_go_code(string $path): ?string
{
    return preg_match('~^/go/([abcdefghjkmnpqrstuvwxyz23456789]{6})/?$~D', strtolower($path), $match) === 1 ? $match[1] : null;
}

function zero_go_is_ours(string $url): bool
{
    $host = strtolower((string) parse_url($url, PHP_URL_HOST));
    return in_array($host, ['zerofoods.id', 'www.zerofoods.id', parse_url(zero_marketing_origin(), PHP_URL_HOST)], true);
}

/** The target when it is safe to send somebody there: https, a real host, and not another short link of ours. */
function zero_go_target($url): ?string
{
    if (!is_string($url) || strlen($url) > 4000 || preg_match('~[\x00-\x20\x7f\\\\]~', $url) === 1) return null;
    $parts = parse_url($url);
    if (!is_array($parts) || isset($parts['user'])) return null;
    // Plain http only leads to a page of this website itself while it runs on a developer's computer.
    $local = strpos(zero_marketing_origin(), 'http://') === 0 && strpos($url, zero_marketing_origin() . '/') === 0;
    $secure = strtolower($parts['scheme'] ?? '') === 'https' && preg_match('~^[a-z0-9-]+(?:\.[a-z0-9-]+)+$~iD', $parts['host'] ?? '') === 1;
    if (!$local && !$secure) return null;
    return zero_go_is_ours($url) && preg_match('~^/go(?:/|$)~i', $parts['path'] ?? '') === 1 ? null : $url;
}

/** Link previews and search robots open links too. They are not customers on their way to a marketplace. */
function zero_go_is_robot(string $agent): bool
{
    return $agent === '' || preg_match('~(?<!cu)bot|crawl|spider|slurp|preview|facebookexternalhit|facebookcatalog|meta-external|whatsapp/|curl/|wget/|python-~i', $agent) === 1;
}

/** The landing page or article that the visitor came from, when it was one of ours. */
function zero_go_page(string $referrer): string
{
    if (!zero_go_is_ours($referrer)) return '';
    if (preg_match('~^/(p|articles/[a-z-]+)/([a-z0-9-]{1,120})/?$~D', (string) parse_url($referrer, PHP_URL_PATH), $match) !== 1) return '';
    if ($match[1] !== 'p') return 'article/' . $match[2];
    return $match[2] === 'preview' ? '' : 'landing/' . $match[2];
}
