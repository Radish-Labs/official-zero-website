<?php
declare(strict_types=1);

// Lets PHP's built-in server behave like the web host: it applies the rules of the real .htaccess.
// Usage: php -S 127.0.0.1:4600 -t <web root> tests/router.php
$root = rtrim($_SERVER['DOCUMENT_ROOT'], '/');
$path = ltrim(rawurldecode((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH)), '/');
$rules = (string) file_get_contents($root . '/.htaccess');

// The file only has conditions of the kind "this file exists".
preg_match_all('~^((?:RewriteCond .+\n)*)RewriteRule\s+(\S+)\s+(\S+)\s+\[([^\]]+)\]~m', $rules, $rewrites, PREG_SET_ORDER);
foreach ($rewrites as [, $conditions, $pattern, $target, $flags]) {
    if (preg_match('~' . $pattern . '~', $path) !== 1) continue;
    preg_match_all('~^RewriteCond %\{DOCUMENT_ROOT\}(\S+) -f$~m', $conditions, $files);
    if (count($files[1]) !== substr_count($conditions, "\n")) throw new RuntimeException('Unknown RewriteCond in .htaccess.');
    if (array_filter($files[1], static fn ($file) => !is_file($root . $file)) !== []) continue;
    if (preg_match('~R=404~', $flags) === 1) {
        http_response_code(404);
        exit('Not found.');
    }
    $_SERVER['SCRIPT_FILENAME'] = $root . $target;
    $_SERVER['SCRIPT_NAME'] = $target;
    require $root . $target;
    return true;
}
preg_match_all('~<Files(Match)? "([^"]+)">\s*Require all denied~', $rules, $denied, PREG_SET_ORDER);
foreach ($denied as [, $match, $name]) {
    if ($match ? preg_match('~' . $name . '~', basename($path)) === 1 : basename($path) === $name) {
        http_response_code(403);
        exit('Forbidden.');
    }
}
if (is_dir($root . '/' . $path) && is_file($root . '/' . rtrim($path, '/') . '/index.html')) {
    header('Content-Type: text/html; charset=utf-8');
    readfile($root . '/' . rtrim($path, '/') . '/index.html');
    return true;
}
if (is_file($root . '/' . $path)) return false;
http_response_code(404);
echo 'Not found.';
