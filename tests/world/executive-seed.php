<?php
declare(strict_types=1);

/**
 * Invented products, prices and costs for a local Executive. Nothing here comes from a real database.
 * php executive-seed.php <folder of the Executive copy>
 */
$app = rtrim($argv[1], '/');
require $app . '/sku-db-bootstrap.php';
require $app . '/storefront-catalog-read.php';
$pdo = jg_sku_db();
$now = gmdate('Y-m-d H:i:s');
$add = static function (string $table, array $row) use ($pdo): void {
    $pdo->prepare('INSERT IGNORE INTO ' . $table . ' (' . implode(',', array_keys($row)) . ') VALUES (' . implode(',', array_fill(0, count($row), '?')) . ')')->execute(array_values($row));
};

foreach ([['zero', 'ZERO', '01'], ['jenang-gemi', 'Jenang Gemi', '02'], ['zfit', 'ZFIT', '06']] as [$id, $name, $code]) $add('sku_brands', ['id' => $id, 'name' => $name, 'code' => $code, 'created_at' => $now]);
foreach ([['ml', 'ml', '01'], ['sachet', 'Sachet', '02']] as [$id, $name, $code]) $add('sku_units', ['id' => $id, 'name' => $name, 'code' => $code, 'created_at' => $now]);
$products = [['zero-syrup', 'zero', 'Syrup', '01'], ['zero-drops', 'zero', 'Drops', '02'], ['zero-maple-topping', 'zero', 'Maple Topping', '06'], ['zfit-fiber-syrup', 'zfit', 'Fiber Syrup', '05'],
    ['zfit-acvs', 'zfit', 'ACVS', '07'], ['jg-bubur', 'jenang-gemi', 'Bubur', '01'], ['jg-jamu', 'jenang-gemi', 'Jamu', '02']];
foreach ($products as [$id, $brand, $name, $code]) $add('sku_products', ['id' => $id, 'brand_id' => $brand, 'name' => $name, 'code' => $code, 'created_at' => $now]);

$flavor = static function (string $brand, string $code, string $name) use ($add, $pdo, $now): string {
    $add('sku_flavors', ['id' => $brand . '-' . $code, 'brand_id' => $brand, 'name' => $name, 'code' => $code, 'created_at' => $now]);
    $found = $pdo->prepare('SELECT id FROM sku_flavors WHERE brand_id=? AND code=?');
    $found->execute([$brand, $code]);
    return (string) $found->fetchColumn();
};
$sku = static fn (string $code, string $tag, string $brand, string $unit, float $volume, string $flavorId, string $product, int $cost, int $price = 0) => $add('sku_skus', [
    'sku' => $code, 'tag' => $tag, 'brand_id' => $brand, 'unit_id' => $unit, 'volume' => $volume, 'astra' => $volume, 'astra_weight_grams' => (int) max(50, $volume * 1.2),
    'flavor_id' => $flavorId, 'product_id' => $product, 'starting_stock' => 500, 'current_stock' => 500, 'stock_trigger' => 10, 'cogs' => $cost, 'sale_price' => $price,
    'created_at' => $now, 'updated_at' => $now,
]);

// The website catalogue of ZERO and ZFIT links fixed SKU codes, so those must exist before its first request.
$cost = ['syrup' => 12000, 'drops' => 9000, 'maple-topping' => 60000, 'fiber-syrup' => 45000, 'acvs' => 14000];
$product = ['syrup' => 'zero-syrup', 'drops' => 'zero-drops', 'maple-topping' => 'zero-maple-topping', 'fiber-syrup' => 'zfit-fiber-syrup'];
foreach (zero_store_explicit_sku_links() as $key => $code) {
    [$slug, $option] = explode(':', $key);
    $brand = str_starts_with($code, '06') ? 'zfit' : 'zero';
    $sku($code, strtoupper(str_replace(':', '-', $key)), $brand, 'ml', ((int) substr($code, 4, 4)) / 10, $flavor($brand, substr($code, 8, 2), ucwords(str_replace('-', ' ', $option))), $product[$slug], $cost[$slug]);
}
$apple = $flavor('zfit', '09', 'Apple Cider Vinegar Syrup');
$sku('060125000907', 'ZFIT-ACVS-250', 'zfit', 'ml', 250, $apple, 'zfit-acvs', 14000);
$sku('060110000907', 'ZFIT-ACVS-100', 'zfit', 'ml', 100, $apple, 'zfit-acvs', 8000);
$original = $flavor('jenang-gemi', '01', 'Original');
$sku('020201500101', 'JG-BUBUR-ORI-15', 'jenang-gemi', 'sachet', 15, $original, 'jg-bubur', 40000, 90000);
$sku('020203000101', 'JG-BUBUR-ORI-30', 'jenang-gemi', 'sachet', 30, $original, 'jg-bubur', 80000, 170000);

$pdo->exec("INSERT INTO sku_packing_defaults (year, month, packing_per_item, updated_by, updated_at) VALUES (YEAR(UTC_TIMESTAMP()), MONTH(UTC_TIMESTAMP()), 2500, 'Fixture', UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE packing_per_item = VALUES(packing_per_item)");
require $app . '/product-costs-bootstrap.php';
jg_product_costs_fill_missing_defaults($pdo);
echo $pdo->query('SELECT COUNT(*) FROM sku_skus')->fetchColumn(), " products\n";
