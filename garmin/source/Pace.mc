using Toybox.Lang;
using Toybox.Math;

// Only numbers and strings cross this boundary. Input and output order follows
// web/pace/pace.vectors.json. No device or activity state belongs in this module.
module Pace {
    const STATUS = 0;
    const REQUIRED = 1;
    const AVG = 2;
    const AT_AVG = 3;
    const ON_PLAN = 4;
    const DELTA = 5;

    function finite(x) {
        if (!(x instanceof Lang.Number || x instanceof Lang.Long ||
              x instanceof Lang.Float || x instanceof Lang.Double)) {
            return false;
        }
        // NaN and both infinities fail this comparison.
        return (x.toDouble() - x.toDouble()) == 0.0d;
    }

    function invalid() {
        return ["invalid", null, null, null, null, null];
    }

    function compute(v) {
        if (!(v instanceof Lang.Array) || v.size() != 8) {
            return invalid();
        }
        for (var i = 0; i < 8; i++) {
            if (!finite(v[i]) || v[i] < 0) {
                return invalid();
            }
        }
        // Widen before division and multiplication, including on long rides.
        var course = v[0].toDouble();
        var left = v[1].toDouble();
        var ridden = v[2].toDouble();
        var elapsed = v[3].toDouble();
        var moving = v[4].toDouble();
        var goal = v[5].toDouble();
        var budget = v[6].toDouble();
        var stops = v[7].toDouble();
        if (course <= 0 || moving > elapsed || stops > budget || budget >= goal) {
            return invalid();
        }

        var avg = null;
        var atAvg = null;
        if (moving > 0 && ridden > 0) {
            avg = ridden / moving * 3.6d;
            atAvg = elapsed + left * moving / ridden + stops;
        }
        if (left == 0) {
            return ["finished", null, avg, elapsed, elapsed, elapsed - goal];
        }
        var available = goal - elapsed - stops;
        var onPlan = elapsed + stops + left * (goal - budget) / course;
        var required = null;
        var status = "noTimeLeft";
        if (available > 0) {
            required = left / available * 3.6d;
            status = "ok";
        }
        return [status, required, avg, atAvg, onPlan, onPlan - goal];
    }

    function duration(seconds) {
        if (!finite(seconds)) { return "--"; }
        var magnitude = seconds < 0 ? -seconds.toDouble() : seconds.toDouble();
        var total = Math.floor(magnitude + 0.5d);
        var hours = Math.floor(total / 3600.0d);
        var mins = Math.floor(total / 60.0d) - hours * 60;
        var secs = total - hours * 3600 - mins * 60;
        var sign = (seconds < 0 && total > 0) ? "-" : "";
        return sign + hours.format("%.0f") + ":" + mins.toNumber().format("%02d")
            + ":" + secs.toNumber().format("%02d");
    }

    function speed(kmh) {
        if (!finite(kmh) || kmh < 0) { return "--"; }
        var rounded = Math.ceil(kmh.toDouble() * 10.0d - 0.0001d) / 10.0d;
        return rounded.format("%.1f");
    }
}
