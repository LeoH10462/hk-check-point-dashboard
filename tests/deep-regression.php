<?php
require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;

// These fixtures write to the database. Run only in a disposable test instance.
if (getenv('BORDERFLOW_DISPOSABLE_TEST') !== '1') {
    throw new RuntimeException('Set BORDERFLOW_DISPOSABLE_TEST=1 only for a disposable database');
}

function ensure(bool $condition, string $message): void
{
    if (!$condition) throw new RuntimeException($message);
}

$mode = $argv[1] ?? 'checks';
if ($mode === 'checks') {
    $failed = [];
    $cases = [
        'seed crossing uses Hong Kong time' => function () {
            $stamp = DB::table('crossing')->where('id',1)->value('occurred_at');
            ensure(abs(now()->getTimestamp() - strtotime($stamp)) < 600, 'Seed timestamp differs from the application clock');
        },
        'import alias follows database collation' => function () {
            $path = tempnam(sys_get_temp_dir(), 'traffic');
            try {
                file_put_contents($path, "Date,Control Point,Direction,Residents,Mainland,Other,Total\n01-01-2020,lo wu,Arrival,1,2,3,6\n");
                Artisan::call('traffic:import', ['file'=>$path, 'source'=>'daily']);
                ensure(DB::table('daily_traffic')->where(['checkpoint_code'=>'LWS','day'=>'2020-01-01','direction'=>'Arrival'])->value('total') === 6, 'Case variant did not resolve to LWS');
            } finally { unlink($path); }
        },
        'blank checkpoint is rejected atomically' => function () {
            $path = tempnam(sys_get_temp_dir(), 'traffic');
            try {
                file_put_contents($path, "Date,Control Point,Direction,Residents,Mainland,Other,Total\n01-01-2020,Regression Temporary Point,Arrival,1,2,3,6\n02-01-2020,,Arrival,1,2,3,6\n");
                $rejected = false;
                try { Artisan::call('traffic:import', ['file'=>$path, 'source'=>'daily']); }
                catch (Throwable) { $rejected = true; }
                ensure($rejected, 'Empty checkpoint was accepted');
                ensure(!DB::table('checkpoint')->where('name','Regression Temporary Point')->exists(), 'Invalid file left a partial checkpoint');
            } finally { unlink($path); }
        },
    ];
    foreach ($cases as $name=>$case) {
        DB::beginTransaction();
        try { $case(); fwrite(STDOUT,"PASS: $name\n"); }
        catch (Throwable $error) { $failed[] = $name; fwrite(STDERR,"FAIL: $name: {$error->getMessage()}\n"); }
        finally { DB::rollBack(); }
    }
    exit($failed ? 1 : 0);
}

if ($mode === 'fixtures') {
    $day = now()->addDays(30);
    while ($day->dayOfWeek !== 5) $day->addDay();
    $tuesday = $day->copy()->addDays(4)->toDateString();
    $day = $day->toDateString();
    DB::table('quota_day')->insert(['day'=>$day,'capacity'=>8]);
    DB::table('quota_day')->insert(['day'=>$tuesday,'capacity'=>8]);
    $slot = DB::table('quota_slot')->insertGetId(['day'=>$day,'opens'=>'09:00:00','capacity'=>5]);
    $closedSlot = DB::table('quota_slot')->insertGetId(['day'=>$tuesday,'opens'=>'09:00:00','capacity'=>5]);
    DB::table('daily_traffic')->insert(['checkpoint_code'=>'LWS','day'=>$day,'direction'=>'Arrival','residents'=>17,'mainland'=>0,'other'=>0,'source'=>'daily']);
    echo json_encode(compact('day','tuesday','slot','closedSlot'));
    exit;
}

if ($mode === 'verify') {
    $slot = DB::table('quota_slot')->where('id',(int) $argv[2])->first();
    ensure($slot !== null, 'Missing fixture slot');
    ensure($slot->reserved === 0, 'Failed requests/cancellation leaked slot capacity');
    ensure(DB::table('quota_day')->where('day',$slot->day)->value('reserved') === 0, 'Failed requests/cancellation leaked day capacity');
    ensure(!DB::table('booking')->where('slot_id',$slot->id)->where('status','<>','cancelled')->exists(), 'Active fixture bookings remain');
    echo "PASS: database quota counters and booking states restored\n";
    exit;
}
throw new InvalidArgumentException('Unknown regression mode');
