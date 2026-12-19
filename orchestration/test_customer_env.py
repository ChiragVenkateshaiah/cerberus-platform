import unittest

from orchestration.customer_env import lines

GOOD = {
    "bucket_names": {
        "value": {
            "bronze": "cerberus-kelvora-bronze-abc",
            "silver": "cerberus-kelvora-silver-abc",
            "gold": "cerberus-kelvora-gold-abc",
            "athena_results": "cerberus-kelvora-athena-abc",
        }
    },
    "fraud_api_endpoint": {"value": "https://abc123.execute-api.ca-central-1.amazonaws.com"},
    "glue_database": {"value": "kelvora_rtr"},
    "athena_workgroup": {"value": "kelvora"},
}


class CustomerEnvTest(unittest.TestCase):
    def test_prints_exports(self):
        out = lines(GOOD)
        self.assertIn("export KELVORA_GOLD_BUCKET=cerberus-kelvora-gold-abc", out)
        self.assertIn("export KELVORA_ATHENA_RESULTS_BUCKET=cerberus-kelvora-athena-abc", out)
        self.assertTrue(any(x.startswith("export API_URL=https://") for x in out))

    def test_shell_text_in_a_value_is_refused(self):
        bad = {
            **GOOD,
            "bucket_names": {"value": {**GOOD["bucket_names"]["value"], "gold": "x; rm -rf ~"}},
        }
        with self.assertRaises(ValueError):
            lines(bad)

    def test_url_with_shell_text_is_refused(self):
        bad = {**GOOD, "fraud_api_endpoint": {"value": "https://a.example/$(id)"}}
        with self.assertRaises(ValueError):
            lines(bad)

    def test_missing_buckets_is_an_error(self):
        with self.assertRaises(ValueError):
            lines({})

    def test_missing_optional_output_is_skipped(self):
        out = lines({"bucket_names": GOOD["bucket_names"]})
        self.assertFalse(any("API_URL" in x for x in out))


if __name__ == "__main__":
    unittest.main()
