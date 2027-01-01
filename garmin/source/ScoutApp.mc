using Toybox.Application;
using Toybox.WatchUi;

class ScoutApp extends Application.AppBase {
    private var field;

    function initialize() {
        AppBase.initialize();
    }

    function getInitialView() {
        field = new ScoutField();
        return [field];
    }

    function onSettingsChanged() {
        if (field != null) { field.reload(); }
    }
}

class ScoutField extends WatchUi.SimpleDataField {
    private var course;
    private var goal;
    private var stops;
    private var credit;
    private var metric;

    function initialize() {
        SimpleDataField.initialize();
        reload();
    }

    function reload() {
        course = Application.Properties.getValue("courseM");
        goal = Application.Properties.getValue("goalMin");
        stops = Application.Properties.getValue("stopMin");
        credit = Application.Properties.getValue("creditPauses");
        metric = Application.Properties.getValue("metric");
        label = "Need km/h";
        if (metric == 1) { label = "Delta (-ahead)"; }
        if (metric == 2) { label = "Target ETA"; }
        if (metric == 3) { label = "Timer ETA"; }
    }

    function compute(info) {
        if (course == null || goal == null || stops == null || course <= 0 ||
            stops < 0 || stops >= goal) { return "Set plan"; }
        if (info.distanceToDestination == null || info.distanceToDestination < 0) {
            return "No route";
        }
        // A zero navigation sample alone cannot establish a recorded finish.
        if (info.distanceToDestination == 0) { return "At end?"; }
        if (info.elapsedTime == null || info.elapsedDistance == null) { return "--"; }
        var elapsed = info.elapsedTime.toDouble() / 1000.0d;
        var timer = 0.0d;
        if (info.timerTime != null) {
            timer = info.timerTime.toDouble() / 1000.0d;
        } else if (metric == 3 || credit) { return "--"; }

        var budget = stops.toDouble() * 60.0d;
        var left = budget;
        if (credit) {
            left = budget - (elapsed - timer);
            if (left < 0) { left = 0.0d; }
        }
        var result = Pace.compute([course, info.distanceToDestination,
            info.elapsedDistance, elapsed, timer, goal.toDouble() * 60.0d, budget, left]);
        if (result[Pace.STATUS].equals("invalid")) { return "--"; }
        if (metric == 1) { return Pace.duration(result[Pace.DELTA]); }
        if (metric == 2) { return Pace.duration(result[Pace.ON_PLAN]); }
        if (metric == 3) { return Pace.duration(result[Pace.AT_AVG]); }
        if (result[Pace.REQUIRED] == null) { return "No time"; }
        return Pace.speed(result[Pace.REQUIRED]);
    }
}
