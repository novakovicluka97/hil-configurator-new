<?php
// GET -> {prices}: what this site offers. Public. Version 1 has no prices; the settings file turns them on.
declare(strict_types=1);
require __DIR__ . '/_lib.php';

route(['GET'], fn () => ['prices' => prices_on()]);
