"""The offline eval and injection harness for the Cerberus investigator (ADR 0039 D7).

Prework for the live eval of step 21.11f. It runs on the fake model at $0. It is not part of the
investigator server: `cerberus_app` and `cerberus_investigator` never import this package, and the
container image does not copy it (`console/Dockerfile.dockerignore`).
"""
