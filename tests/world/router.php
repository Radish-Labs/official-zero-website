<?php
declare(strict_types=1);

/**
 * Local web server for the real websites and for Executive, used by tests/world/world.mjs only.
 *
 * It follows the rewrite and access rules in each site's own .htaccess, so a wrong rule shows up here and not after a release.
 * WORLD_KIND says which site it serves.
 */
$kind = (string) getenv('WORLD_KIND');
$root = rtrim((string) $_SERVER['DOCUMENT_ROOT'], '/');
$path = rawurldecode((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH));

// The real shops are the only origins that Executive and the visit counter accept. Their local copies take their place, nothing else does.
$shops = [(string) getenv('WORLD_ZERO') => 'https://zerofoods.id', (string) getenv('WORLD_JG') => 'https://jenanggemi.com'];
$origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
if (isset($shops[$origin])) {
    $_SERVER['HTTP_ORIGIN'] = $shops[$origin];
    header_register_callback(static function () use ($origin): void {
        foreach (headers_list() as $line) {
            if (stripos($line, 'Access-Control-Allow-Origin:') === 0) header('Access-Control-Allow-Origin: ' . $origin);
        }
    });
}
if ($kind === 'executive') {
    // Signs a test browser in. The real code is not known here and is not needed.
    if ($path === '/fixture-session') {
        require $root . '/auth.php';
        jg_admin_start_session();
        $_SESSION['jg_admin_authenticated'] = true;
        $_SESSION['jg_admin_login_at'] = time();
        header('Location: ' . (string) ($_GET['to'] ?? '/'), true, 302);
        return true;
    }
    // The ZERO website asks for this address first when it does not run on zerofoods.id.
    if ($path === '/api/catalog') {
        $path = '/api/zero-store/';
        $_GET['action'] = 'catalog';
        $_SERVER['REQUEST_URI'] = '/api/zero-store/?action=catalog';
    }
}

$target = ltrim($path, '/');
$refused = false;
$sections = [];
$rules = is_file($root . '/.htaccess') ? file($root . '/.htaccess', FILE_IGNORE_NEW_LINES) : [];
foreach ($rules as $line) {
    if (!preg_match('~^\s*RewriteRule\s+(\S+)\s+(\S+)(?:\s+\[([^\]]*)\])?~', $line, $rule)) continue;
    if (!preg_match('~' . str_replace('~', '\~', $rule[1]) . '~', $target, $match)) continue;
    $flags = array_map('trim', explode(',', $rule[3] ?? ''));
    foreach ($flags as $flag) {
        if (preg_match('~^R=(\d+)$~', $flag, $code)) {
            http_response_code((int) $code[1]);
            if ((int) $code[1] < 400) header('Location: ' . $rule[2]);
            return true;
        }
    }
    if ($rule[2] !== '-') $target = ltrim((string) preg_replace_callback('~\$(\d)~', static fn ($m) => $match[(int) $m[1]] ?? '', $rule[2]), '/');
    if (array_intersect($flags, ['END', 'L'])) break;
}
foreach ($rules as $line) {
    if (preg_match('~^\s*<Files(Match)?\s+"([^"]+)"~', $line, $open)) $sections[] = $open[1] === '' ? '^' . preg_quote($open[2], '~') . '$' : $open[2];
    elseif (preg_match('~^\s*</Files~', $line)) array_pop($sections);
    elseif ($sections && preg_match('~^\s*Require all denied~', $line) && preg_match('~' . str_replace('~', '\~', end($sections)) . '~', basename($target))) $refused = true;
}
if ($refused) {
    http_response_code(403);
    echo 'Forbidden';
    return true;
}

$file = realpath($root . '/' . $target);
if ($file !== false && is_dir($file)) {
    if (!str_ends_with($path, '/') && $target === ltrim($path, '/')) {
        // Like Apache: what stands behind the question mark comes along.
        $query = (string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_QUERY);
        header('Location: ' . $path . '/' . ($query === '' ? '' : '?' . $query), true, 301);
        return true;
    }
    $file = realpath($file . '/index.php') ?: realpath($file . '/index.html');
}
if ($file === false || !str_starts_with($file, $root . '/')) {
    http_response_code(404);
    echo 'Not found';
    return true;
}

$type = strtolower(pathinfo($file, PATHINFO_EXTENSION));
// The websites know the real addresses of Executive. Their local copies talk to the local one instead.
$settings = (string) getenv('WORLD_PAGE_SETTINGS');
if ($settings !== '' && in_array($type, ['php', 'html'], true)) {
    ob_start(static function (string $html) use ($settings, $type): string {
        $isPage = $type === 'html';
        foreach (headers_list() as $line) if (stripos($line, 'Content-Type: text/html') === 0) $isPage = true;
        // Landing pages allow no script inside the page. Only this copy adds one, so only this copy drops that rule.
        if ($isPage) header_remove('Content-Security-Policy');
        return $isPage ? (string) preg_replace('~<head[^>]*>~i', '$0<script>' . str_replace(['\\', '$'], ['\\\\', '\$'], $settings) . '</script>', $html, 1) : $html;
    });
}
if ($type === 'html') {
    header('Content-Type: text/html; charset=utf-8');
    readfile($file);
    return true;
}
if ($type !== 'php') {
    if ('/' . $target === $path) return false;
    header('Content-Type: ' . (mime_content_type($file) ?: 'application/octet-stream'));
    readfile($file);
    return true;
}
$_SERVER['SCRIPT_FILENAME'] = $file;
$_SERVER['SCRIPT_NAME'] = $_SERVER['PHP_SELF'] = substr($file, strlen($root));
chdir(dirname($file));
require $file;
return true;
