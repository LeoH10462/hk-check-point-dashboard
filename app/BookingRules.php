<?php
namespace App;

use DateTimeImmutable;
use DateTimeInterface;
use DateTimeZone;

final class BookingRules
{
    public static function canBook(string $day, bool $tueWedFree, DateTimeInterface $now): bool
    {
        $travelDay = new DateTimeImmutable($day, new DateTimeZone('Asia/Hong_Kong'));
        if ($tueWedFree && in_array((int) $travelDay->format('N'), [2, 3], true)) {
            return false;
        }
        return $now < $travelDay->modify('-1 day')->setTime(12, 0);
    }
}
