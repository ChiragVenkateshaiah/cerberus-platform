"""The real Bedrock runtime of the console (plan milestone 2, item 4). Imported only by a function.

See runtime.py. Nothing under cerberus_investigator, the server image or `make verify` imports this
package: cerberus_app/server.py (`--bedrock`) and eval_inv/__main__.py (`--live`) import it lazily.
"""
