<?php
declare(strict_types=1);
require_once __DIR__ . '/article-delivery.php';
require_once __DIR__ . '/landing-delivery.php';

// Adds the articles of the Marketing app to the ones from Executive. The two sources do not
// depend on each other: each has its own request and its own last good copy. A story from
// Executive always wins when both have the same topic and slug.

/** A story from Marketing in the shape that article-delivery.php works with. */
function zero_marketing_article_post(array $page): array
{
    $seo = is_array($page['seo'] ?? null) ? $page['seo'] : [];
    $lang = ($page['lang'] ?? 'id') === 'en' ? 'en' : 'id';
    $brand = ($page['brand'] ?? '') === 'zfit' ? 'zfit' : 'zero';
    return [
        'source' => 'marketing', 'status' => 'published', 'lang' => $lang,
        'topic' => (string) ($page['topic'] ?? ''), 'slug' => (string) ($page['slug'] ?? ''),
        'title' => (string) ($page['title'] ?? ''), 'excerpt' => (string) ($page['summary'] ?? ''),
        'author' => (string) ($page['author'] ?? ''), 'reading_minutes' => (int) ($page['minutes'] ?? 0),
        'featured_image_url' => (string) (($seo['image'] ?? '') ?: ($page['image'] ?? '')),
        'seo_title' => (string) ($seo['title'] ?? ''), 'seo_description' => (string) ($seo['description'] ?? ''),
        'index' => ($seo['index'] ?? $page['index'] ?? true) !== false,
        'scheduled_at_utc' => zero_landing_date($page['published_at'] ?? null),
        'updated_at' => zero_landing_date($page['updated_at'] ?? null),
        'body_html' => '<div class="mk-page" lang="' . $lang . '" data-i18n-skip data-mk-page="article/' . zero_landing_escape($page['slug'] ?? '')
            . '" data-mk-brand="' . $brand . '" data-mk-collect="' . zero_landing_escape(zero_marketing_base() . '/collect') . '">' . ($page['html'] ?? '') . '</div>',
    ];
}

/** The last answer of Executive that was fine. It is only used while Executive does not answer. */
function zero_marketing_executive_copy(array $payload): array
{
    $folder = zero_marketing_cache();
    if ($folder === '') return $payload;
    $file = $folder . '/executive-articles.json';
    if ($payload === []) {
        $saved = zero_marketing_load($file);
        return $saved && time() - $saved['at'] < ZERO_MARKETING_KEEP ? $saved['payload'] : [];
    }
    if (time() - (int) @filemtime($file) >= ZERO_MARKETING_FRESH) {
        zero_marketing_save($file, ['at' => time(), 'checked' => time(), 'status' => 200, 'payload' => $payload]);
    }
    return $payload;
}

/**
 * @param array $payload the answer of Executive, or [] when it failed
 * @param string $topic and $slug: the story that somebody opened. Without $slug it is a list.
 * @return array{0:array, 1:bool} what to show, and true when the page has to say "try again later"
 */
function zero_marketing_articles(array $payload, string $topic = '', string $slug = ''): array
{
    $payload = zero_marketing_executive_copy($payload);
    $failed = $payload === [];
    $posts = zero_article_posts($payload);
    $taken = array_fill_keys(array_map(static fn ($post) => $post['topic'] . '/' . $post['slug'], $posts), true);
    $pages = [];
    if ($slug === '') {
        $pages = zero_marketing_pages('article')['pages'];
    } elseif (preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $slug) === 1 && !isset($taken[$topic . '/' . $slug])) {
        $result = zero_marketing_page('article', $slug);
        if ($result['page']) $pages = [$result['page']];
        // Nobody can tell whether the story exists, so this is no "not found".
        elseif ($result['status'] === 503) $failed = true;
    }
    $added = array_filter(array_map('zero_marketing_article_post', $pages), static fn ($post) => !isset($taken[$post['topic'] . '/' . $post['slug']]));
    $added = zero_article_posts(['available' => true, 'visibility' => 'live', 'posts' => $added]);
    if ($added === []) return [$payload, $failed];

    $time = static fn ($post) => (int) strtotime((string) ($post['scheduled_at_utc'] ?? $post['created_at'] ?? ''));
    $posts = array_merge($posts, $added);
    usort($posts, static fn ($a, $b) => $time($b) <=> $time($a));
    return [['ok' => true, 'available' => true, 'visibility' => 'live', 'posts' => $posts], false];
}

/** The stories of both sources for the sitemap. It only fails when there is nothing to list because of an outage. */
function zero_marketing_sitemap_articles(): array
{
    try {
        $payload = zero_article_feed();
    } catch (Throwable $error) {
        error_log('ZERO article sitemap: ' . $error->getMessage());
        $payload = [];
    }
    [$payload, $failed] = zero_marketing_articles($payload);
    if ($failed) throw new RuntimeException('No article source is available.');
    return $payload;
}

/** A story from Marketing uses the blocks of the landing pages, so it needs their styles and scripts too. */
function zero_marketing_article_assets(string $html): string
{
    // A story that opens with a picture needs no cover above it. Mostly that is the very same picture.
    $html = preg_replace('~<img class="article-view-cover[^>]*>(?=<div class="article-body[^>]*><div class="mk-page"[^>]*>\s*<(?:figure|section) class="mk-(?:image|gallery|video)")~', '', $html, 1) ?? $html;
    // The policy of such a page also stops an onload attribute, so landing.js switches the fonts on.
    $html = str_replace(' onload="this.media=\'all\'"', ' data-late-font', $html);
    $template = (string) @file_get_contents(__DIR__ . '/landing.html');
    return str_replace('</head>', zero_landing_assets($template, $html) . "\n</head>", $html);
}

/** An article that is not published yet, in the look of the published ones. */
function zero_marketing_article_preview(array $page): string
{
    $topics = zero_article_topics();
    $post = ['slug' => 'pratinjau'] + zero_marketing_article_post(['published_at' => null] + $page);
    if (!isset($topics[$post['topic']])) $post['topic'] = array_key_first($topics);
    // Without these the browser does not count anything.
    $post['body_html'] = preg_replace('~ data-mk-(?:page|collect)="[^"]*"~', '', $post['body_html'], 2);
    $template = file_get_contents(__DIR__ . '/articles/index.html');
    if ($template === false) throw new RuntimeException('Article template is unavailable.');
    $payload = ['available' => true, 'visibility' => 'live', 'posts' => [$post]];
    $html = zero_article_response($template, '/articles/' . $post['topic'] . '/' . $post['slug'] . '/', $payload)['html'];
    $html = preg_replace('~(<meta name="robots" content=")[^"]*~', '${1}noindex, nofollow, noarchive', $html);
    $html = preg_replace('~<link rel="canonical"[^>]*>|<script\b[^>]*data-articles-schema[^>]*>.*?</script>~s', '', $html);
    $html = preg_replace('~(<body\b[^>]*)>~', '$1 data-mk-preview>' . zero_landing_preview_notice(), $html, 1);
    return zero_marketing_article_assets($html);
}
