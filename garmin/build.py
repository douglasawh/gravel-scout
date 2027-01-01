"""Generate Connect IQ unit tests or build a local Edge 1050 data field."""
import argparse
import json
import math
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent
VECTORS = ROOT.parent / "web/pace/pace.vectors.json"
OUTPUT = ROOT / "bin"
DEVICE = "edge1050"
FIELDS = "plannedRouteM remainingM riddenM elapsedS movingS targetFinishS plannedStopTotalS plannedStopLeftS"
OUTPUTS = "status requiredKmh movingAvgKmh finishAtAvgS finishOnPlanS planDeltaS"


def literal(value):
    if value is None:
        return "null"
    if isinstance(value, str):
        return json.dumps(value)
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError("Only finite numeric vectors are supported")
    if isinstance(value, int):
        return str(value)
    return str(value) + "d"


def test_source(data):
    if data["fields"] != FIELDS.split() or data["outputs"] != OUTPUTS.split():
        raise ValueError("Update the Monkey C field ordering before generating tests")
    lines = ["// Generated from shared synthetic cases. Do not edit."]
    for index, case in enumerate(data["cases"]):
        values, expected = case["in"], case["out"]
        if len(values) != 8 or len(expected) != 6:
            raise ValueError("Unexpected pacing vector width")
        lines += ["(:test)", f"function paceCase{index}(logger) {{",
                  "    var got = Pace.compute([" + ", ".join(map(literal, values)) + "]);"]
        for i, (field, want) in enumerate(zip(data["outputs"], expected)):
            if i == 0:
                check = f"got[0].equals({literal(want)})"
            elif want is None:
                check = f"got[{i}] == null"
            else:
                tol = data["tolerance"]["kmh" if field.endswith("Kmh") else "s"]
                check = (f"got[{i}] != null && (got[{i}] - ({literal(want)})).abs()"
                         f" <= {literal(tol)}")
            lines.append(f'    if (!({check})) {{ logger.debug("{field}"); return false; }}')
        lines += ["    return true;", "}"]
    for key, method in [("formatDuration", "duration"), ("formatRequiredKmh", "speed")]:
        for i, (value, want) in enumerate(data[key]):
            lines += ["(:test)", f"function {method}Case{i}(logger) {{",
                      f"    return Pace.{method}({literal(value)}).equals({literal(want)});", "}"]
    lines += ["(:test)", "function badInputs(logger) {",
              '    var bad = [null, -1, "300", true];',
              "    for (var i = 0; i < 8; i++) {",
              "        for (var j = 0; j < bad.size(); j++) {",
              "            var row = [80000,40000,40000,4680,4680,9600,300,300];",
              "            row[i] = bad[j];",
              '            if (!Pace.compute(row)[0].equals("invalid")) { return false; }',
              "        }", "    }", "    return true;", "}"]
    return "\n".join(lines) + "\n"


def validate():
    ns = {"iq": "http://www.garmin.com/xml/connectiq"}
    manifest = ET.parse(ROOT / "manifest.xml")
    products = manifest.findall(".//iq:product", ns)
    if [item.get("id") for item in products] != [DEVICE]:
        raise ValueError("Unexpected build target")
    if manifest.findall(".//iq:uses-permission", ns):
        raise ValueError("The data field should not request permissions")
    resources = ROOT / "resources"
    props = {item.attrib["id"] for item in ET.parse(resources / "settings/properties.xml").getroot()}
    settings = ET.parse(resources / "settings/settings.xml")
    if {"@Properties." + key for key in props} != {x.attrib["propertyKey"] for x in settings.getroot()}:
        raise ValueError("Unmatched application setting")
    strings = {"@Strings." + item.attrib["id"] for item in ET.parse(resources / "strings/strings.xml").getroot()}
    for tree in (settings, manifest):
        for node in tree.iter():
            for item in [node.text or "", *node.attrib.values()]:
                if item.startswith("@Strings.") and item not in strings:
                    raise ValueError("Missing localized resource " + item)
    draw = resources / "drawables/drawables.xml"
    for icon in ET.parse(draw).getroot():
        if not (draw.parent / icon.attrib["filename"]).is_file():
            raise ValueError("Launcher icon missing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--key", type=Path, help="Path to an existing local developer key outside this checkout")
    parser.add_argument("--test", action="store_true", help="Build a simulator test binary")
    args = parser.parse_args()
    validate()
    source = test_source(json.loads(VECTORS.read_text(encoding="utf-8")))
    test_dir = OUTPUT / "generated"
    test_dir.mkdir(parents=True, exist_ok=True)
    preview = (ROOT / "preview.html.in").read_text(encoding="utf-8")
    pace = VECTORS.with_name("pace.js").read_text(encoding="utf-8")
    (OUTPUT / "Edge1050-preview.html").write_text(
        preview.replace("// SHARED_PACE", pace.replace("export function ", "function ")),
        encoding="utf-8",
    )
    (test_dir / "PaceTests.mc").write_text(source, encoding="utf-8")
    print(f"Validated {DEVICE} resources and generated {source.count('(:test)')} tests.")
    if not args.key:
        print("Source checks only. No SDK build requested.")
        return
    key = args.key.resolve()
    if not key.is_file() or key.is_relative_to(ROOT.parent):
        parser.error("Provide an existing developer key outside this checkout")
    jungle = "monkey.jungle"
    output = "bin/Scout.prg"
    flags = []
    if args.test:
        jungle = "tests.jungle"
        output = "bin/ScoutTests.prg"
        flags = ["--unit-test"]
    subprocess.run(["monkeyc", "-f", jungle, "-d", DEVICE, "-y", str(key),
                    "-o", output, *flags], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
