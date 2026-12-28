#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Cards must not be added to the app without raising CATALOGUE_VERSION.

An installed app asks the server only for a catalogue newer than the one it was built with. Six promo cards were
added while the number stayed at 8, so every phone was told it was up to date and none of them could arrive.

Run with: python tools/test_catalogue_version.py
"""
import io, json, os, re, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import catalogue  # noqa: E402

SRC = io.open(catalogue.SRC, encoding="utf-8").read()
KNOWN = json.load(io.open(catalogue.VERSIONS, encoding="utf-8"))
ROW = re.compile(r'\n[ \t]*\["EPR-030",')


class CatalogueVersion(unittest.TestCase):
    def test_the_app_and_the_record_agree(self):
        self.assertEqual(catalogue.version_problem(SRC, KNOWN), "")

    def test_adding_or_removing_a_card_without_a_new_version_fails(self):
        self.assertEqual(len(ROW.findall(SRC)), 1)
        renamed = SRC.replace('["EPR-030",', '["EPR-999",', 1)
        self.assertIn("still %d" % catalogue.baked_version(SRC), catalogue.version_problem(renamed, KNOWN))

    def test_a_new_version_has_to_be_recorded_and_never_goes_back(self):
        v = catalogue.baked_version(SRC)
        at = lambda n: SRC.replace("var CATALOGUE_VERSION = %d;" % v, "var CATALOGUE_VERSION = %d;" % n)
        self.assertIn("not recorded", catalogue.version_problem(at(v + 1), KNOWN))
        older = dict(KNOWN, **{str(v - 1): catalogue.fingerprint(SRC)})
        self.assertIn("went back", catalogue.version_problem(at(v - 1), older))

    def test_correcting_a_card_does_not_need_a_new_version(self):
        self.assertEqual(catalogue.fingerprint(SRC), catalogue.fingerprint(SRC.replace('"Near Mint"', '"NM"')))


if __name__ == "__main__":
    unittest.main()
