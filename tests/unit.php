<?php
require __DIR__.'/../app/BookingRules.php';
require __DIR__.'/../app/QueueModel.php';

use App\BookingRules;
use App\QueueModel;

$checks = 0;
function check(bool $condition, string $message): void
{
    global $checks;
    if (!$condition) {
        throw new RuntimeException($message);
    }
    $checks++;
}

// Fixed instants keep deadline and policy regression cases independent of the host clock.
check(BookingRules::canBook('2026-12-04', true, new DateTimeImmutable('2026-12-03T11:59:59+08:00')), 'Before noon is eligible');
check(!BookingRules::canBook('2026-12-04', true, new DateTimeImmutable('2026-12-03T12:00:00+08:00')), 'Noon is the exclusive deadline');
check(!BookingRules::canBook('2026-12-04', true, new DateTimeImmutable('2026-12-03T12:00:01+08:00')), 'Expired slots are unavailable');
check(!BookingRules::canBook('2026-12-04', true, new DateTimeImmutable('2026-12-04T00:00:00+08:00')), 'Travel-day bookings are unavailable');
check(BookingRules::canBook('2026-12-04', true, new DateTimeImmutable('2026-12-03T03:59:59Z')), 'Deadline uses Hong Kong time with a UTC clock');
check(!BookingRules::canBook('2026-12-04', true, new DateTimeImmutable('2026-12-03T04:00:00Z')), 'UTC equivalent of noon is excluded');
foreach (['2026-12-08', '2026-12-09'] as $day) {
    check(!BookingRules::canBook($day, true, new DateTimeImmutable('2026-12-01T00:00:00Z')), 'Existing Tuesday/Wednesday slots must obey the policy');
    check(BookingRules::canBook($day, false, new DateTimeImmutable('2026-12-01T00:00:00Z')), 'Earlier policy allows Tuesday/Wednesday');
}

foreach ([[0,0,1,1,0], [30,35,20,12,0], [0,0,60,1,100], [1500,1500,1,1,10000], [30,0,20,12,0]] as $parameters) {
    $series = QueueModel::run(...$parameters);
    check(count($series) === 60, 'Simulation lasts 60 minutes');
    $queue = $parameters[4];
    foreach ($series as $row) {
        check($row['queue'] === $queue + $row['arrivals'] - $row['served'], 'Queue conserves passengers');
        check($row['queue'] >= 0 && $row['served'] <= $parameters[3] * 4, 'Queue and service respect capacity');
        $queue = $row['queue'];
    }
}
check(QueueModel::run(0,0,1,1,100)[24]['queue'] === 0, 'Initial queue clears after 25 minutes');
check(QueueModel::run(30,0,20,12,0)[59]['wait'] == 0, 'Below-capacity baseline has no queue');
echo "PASS: $checks checks (booking deadlines, policy, timezone and queue conservation).\n";
