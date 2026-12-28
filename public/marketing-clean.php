<?php
declare(strict_types=1);

// The text of a page comes from Marketing and is shown next to the shop's order form. So only the plain building
// blocks of a page get through here: no forms, no styles, no foreign frames. The page is written anew from what
// PHP understood, so nothing can hide between broken quotes. A page with code in it is refused as a whole.
// jenanggemi.com has these lists too, in public/marketing/clean.php.

const ZERO_MARKETING_TAGS = [
    'a', 'article', 'aside', 'b', 'blockquote', 'br', 'caption', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'div', 'dl', 'dt',
    'em', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'iframe', 'img', 'ins', 'li', 'mark',
    'ol', 'p', 'picture', 'q', 's', 'section', 'small', 'source', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot',
    'th', 'thead', 'time', 'tr', 'u', 'ul', 'video',
];
const ZERO_MARKETING_VOID_TAGS = ['br', 'col', 'hr', 'img', 'source'];
// These are dropped with everything in them. Other unknown tags only lose the tag and keep their text.
const ZERO_MARKETING_DROPPED_TAGS = ['style', 'template', 'noscript', 'applet', 'svg', 'math', 'form', 'select', 'textarea', 'title', 'head', 'frameset', 'audio', 'canvas'];
// No id: the browser offers an element with an id as window.<id>, and there the shop looks for the address that gets its orders.
const ZERO_MARKETING_ATTRIBUTES = [
    'class', 'lang', 'title', 'role', 'alt', 'width', 'height', 'loading', 'decoding', 'sizes', 'datetime', 'cite', 'open', 'start', 'reversed', 'value',
    'colspan', 'rowspan', 'scope', 'span', 'controls', 'preload', 'playsinline', 'muted', 'loop', 'type', 'media', 'allowfullscreen',
    'data-mk-products', 'data-mk-buy', 'data-mk-handoff',
];

/** The HTML with nothing but the allowed building blocks, or null when it holds code or cannot be read. */
function zero_marketing_clean(string $html): ?string
{
    if (!class_exists('DOMDocument')) {
        error_log('ZERO marketing feed: PHP has no DOM extension.');
        return null;
    }
    // First the text itself: a browser reads some broken tags in another way than PHP.
    // In tidy HTML the text inside an attribute can never be code, so alt="Gratis ongkir = hemat" is fine there.
    $tidy = '~^(?:[^<>]++|</?[a-z][a-z0-9]*+(?:[ \t\n]++[a-z][a-z0-9-]*+(?:="[^"<>]*+")?+)*+[ \t\n]*+/?>)*+$~iD';
    $tags = preg_match($tidy, $html) === 1 ? (string) preg_replace('~="[^"<>]*"~', '=""', $html) : $html;
    if (preg_match('~<\s*/?\s*(?:script|object|embed|base|meta)\b|<[^>]*[\s/"\'](?:on[a-z]+|srcdoc)\s*=~i', $tags) === 1) return null;

    $document = new DOMDocument();
    $before = libxml_use_internal_errors(true);
    $read = $document->loadHTML('<!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"></head><body>' . $html . '</body></html>', LIBXML_NONET | LIBXML_COMPACT);
    libxml_clear_errors();
    libxml_use_internal_errors($before);
    $body = $read ? $document->getElementsByTagName('body')->item(0) : null;
    if ($body === null) return null;

    $path = new DOMXPath($document);
    if ($path->query('.//script | .//object | .//embed | .//base | .//meta | .//@*[starts-with(name(), "on") or name() = "srcdoc"]', $body)->length > 0) return null;
    foreach ($path->query('.//@href | .//@src', $body) as $address) {
        if (preg_match('~^(?:java|vb)script:~i', (string) preg_replace('~[\x00-\x20]+~', '', $address->nodeValue)) === 1) return null;
    }

    $clean = '';
    foreach ($body->childNodes as $node) $clean .= zero_marketing_clean_node($node, 0);
    return $clean;
}

function zero_marketing_clean_node(DOMNode $node, int $depth): string
{
    if ($node instanceof DOMText) return htmlspecialchars($node->data, ENT_NOQUOTES | ENT_SUBSTITUTE, 'UTF-8');
    if (!$node instanceof DOMElement || $depth > 40) return '';
    $tag = strtolower($node->tagName);
    if (in_array($tag, ZERO_MARKETING_DROPPED_TAGS, true)) return '';

    $inside = '';
    foreach ($node->childNodes as $child) $inside .= zero_marketing_clean_node($child, $depth + 1);
    if (!in_array($tag, ZERO_MARKETING_TAGS, true)) return $inside;

    $attributes = zero_marketing_clean_attributes($node, $tag);
    // Without an address that is allowed, these two would be an empty box.
    if (in_array($tag, ['iframe', 'img'], true) && !isset($attributes['src'])) return '';
    $html = '<' . $tag;
    foreach ($attributes as $name => $value) $html .= ' ' . $name . '="' . htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') . '"';
    if (in_array($tag, ZERO_MARKETING_VOID_TAGS, true)) return $html . '>';
    return $html . '>' . ($tag === 'iframe' ? '' : $inside) . '</' . $tag . '>';
}

function zero_marketing_clean_attributes(DOMElement $node, string $tag): array
{
    $clean = [];
    foreach ($node->attributes as $attribute) {
        $name = strtolower($attribute->nodeName);
        $value = trim((string) $attribute->nodeValue);
        $allowed = match (true) {
            $name === 'href' => $tag === 'a' && zero_marketing_is_link($value),
            $name === 'src' && $tag === 'iframe' => zero_marketing_is_frame($value),
            $name === 'src' || $name === 'poster' => zero_marketing_is_media($value),
            $name === 'srcset' => array_filter(explode(',', $value), static fn ($one) => !zero_marketing_is_media((string) strtok(trim($one), ' '))) === [],
            $name === 'target' => $value === '_blank',
            default => in_array($name, ZERO_MARKETING_ATTRIBUTES, true) || preg_match('~^aria-[a-z-]+$~D', $name) === 1,
        };
        if ($allowed) $clean[$name] = $value;
    }
    if ($tag === 'a' && preg_match('~^https://~i', $clean['href'] ?? '') === 1) {
        $clean['rel'] = preg_match('~\bnofollow\b~i', $node->getAttribute('rel')) === 1 ? 'noopener nofollow' : 'noopener';
    }
    if ($tag === 'iframe') $clean += ['title' => 'Video', 'loading' => 'lazy', 'referrerpolicy' => 'strict-origin-when-cross-origin'];
    return $clean;
}

/** https, a place on this website or this page, mail or telephone. Never //host. */
function zero_marketing_is_link(string $url): bool
{
    return preg_match('~[\x00-\x20\x7f\\\\]~', $url) !== 1 && preg_match('~^(?:https://[^/]|/(?!/)|#|mailto:|tel:)~i', $url) === 1;
}

function zero_marketing_is_media(string $url): bool
{
    if (preg_match('~[\x00-\x20\x7f\\\\]~', $url) === 1) return false;
    if (preg_match('~^(?:https://[^/]|/(?!/))~i', $url) === 1) return true;
    // Pictures of a Marketing that runs on this same computer, for tests.
    return str_starts_with(zero_marketing_base(), 'http://') && str_starts_with($url, zero_marketing_base() . '/');
}

function zero_marketing_is_frame(string $url): bool
{
    return preg_match('~^https://www\.youtube(?:-nocookie)?\.com/embed/[\w-]{5,40}(?:\?[^\x00-\x20\x7f\\\\]*)?$~iD', $url) === 1;
}
