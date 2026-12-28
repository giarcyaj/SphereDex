"""Every selectable Sphere must be installable on all three platforms."""
import json
from pathlib import Path
import re
import struct
import unittest
from urllib.parse import urljoin
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "app/src/main"
IOS = ROOT / "ios/SphereDex"
WEB = ROOT / "docs/app"
APP = (ROOT / "src/paldeck.html").read_text(encoding="utf-8")
KEYS = json.loads(re.search(r"var SPHERE_ICON_KEYS\s*=\s*(\[.*?\]);", APP).group(1))
NS = "{http://schemas.android.com/apk/res/android}"


class SphereIcons(unittest.TestCase):
    def check_png(self, path, size, opaque=False):
        with path.open("rb") as image:
            header = image.read(26)
        self.assertEqual(header[:8], b"\x89PNG\r\n\x1a\n", path)
        self.assertEqual(struct.unpack(">II", header[16:24]), (size, size), path)
        if opaque:
            self.assertEqual(header[25], 2, f"{path} must be RGB without alpha")

    def test_web_manifests_preserve_app_identity_and_resolve_their_icons(self):
        base = json.loads((WEB / "manifest.webmanifest").read_text(encoding="utf-8"))
        for key in KEYS:
            path = WEB / "icons" / (key + ".webmanifest")
            data = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(data.get("id"), base.get("id"))
            for field in ("scope", "start_url"):
                self.assertEqual(urljoin("/app/icons/" + path.name, data[field]), urljoin("/app/", base[field]))
            self.assertEqual({(i["purpose"], i["sizes"]) for i in data["icons"]},
                             {("any", "512x512"), ("any", "192x192"), ("maskable", "512x512")})
            for icon in data["icons"]:
                self.assertTrue(icon["src"].startswith(key))
                self.check_png(path.parent / icon["src"], int(icon["sizes"].split("x")[0]))

    def test_android_aliases_match_the_bridge_and_resolve_adaptive_and_legacy_icons(self):
        root = ET.parse(ANDROID / "AndroidManifest.xml")
        aliases = {a.get(NS + "name")[1:]: a for a in root.findall("application/activity-alias")}
        enabled = [k for k, a in aliases.items() if a.get(NS + "enabled") == "true"]
        self.assertEqual(enabled, ["AliasDefault"])
        kotlin = (ANDROID / "java/app/spheredex/MainActivity.kt").read_text(encoding="utf-8")
        mapping = dict(re.findall(r'"(\w+)" to "(Alias\w+)"', kotlin))
        self.assertEqual(set(mapping), set(KEYS) | {"default"})
        self.assertEqual(set(mapping.values()), set(aliases))
        for key in KEYS:
            alias = aliases[mapping[key]]
            for attr in ("icon", "roundIcon"):
                name = alias.get(NS + attr).split("/")[-1]
                self.assertIn(key, name)
                self.check_png(ANDROID / "res/mipmap-xxxhdpi" / (name + ".png"), 192)
                xml = ET.parse(ANDROID / "res/mipmap-anydpi-v26" / (name + ".xml"))
                fg = xml.find("foreground").get(NS + "drawable").split("/")[-1]
                self.assertEqual(fg, "ic_launcher_" + key + "_foreground")
                self.check_png(ANDROID / "res/mipmap-xxxhdpi" / (fg + ".png"), 432)

    def test_ios_alternate_names_match_both_build_configurations_and_assets(self):
        controller = (IOS / "SphereDex/WebViewController.swift").read_text(encoding="utf-8")
        mapping = dict(re.findall(r'"(\w+)": "(Sphere\w+)"', controller))
        self.assertEqual(set(mapping), set(KEYS))
        for rel, count in (("project.yml", 1), ("SphereDex.xcodeproj/project.pbxproj", 2)):
            text = (IOS / rel).read_text(encoding="utf-8")
            values = re.findall(r'ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES[: =]+"([^"]+)"', text)
            self.assertEqual(len(values), count)
            for value in values:
                self.assertEqual(set(value.split()), set(mapping.values()))
        for name in mapping.values():
            asset = IOS / "SphereDex/Assets.xcassets" / (name + ".appiconset")
            entry = json.loads((asset / "Contents.json").read_text(encoding="utf-8"))["images"][0]
            self.check_png(asset / entry["filename"], 1024, opaque=True)


if __name__ == "__main__":
    unittest.main()
