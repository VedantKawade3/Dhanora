import ssl
from unittest.mock import patch

import certifi
import psycopg
import pytest

from backend.db import transaction


@pytest.mark.parametrize(
    "vercel, override, expected",
    [
        ("1", None, certifi.where()),
        ("1", "", certifi.where()),
        ("1", "/custom/ca.pem", "/custom/ca.pem"),
        ("", None, "system"),
    ],
)
def test_remote_database_tls(monkeypatch, vercel, override, expected):
    monkeypatch.setenv("VERCEL", vercel)
    monkeypatch.setenv("DATABASE_URL", "postgresql://pooler.example/db?sslmode=require")
    monkeypatch.delenv("PGSSLROOTCERT", raising=False)
    if override is not None:
        monkeypatch.setenv("PGSSLROOTCERT", override)
    with patch("backend.db.psycopg.connect", side_effect=psycopg.OperationalError) as connect:
        with pytest.raises(psycopg.OperationalError), transaction():
            pytest.fail("A failed connection must not open a transaction")
    connect.assert_called_once()
    args, options = connect.call_args
    params = psycopg.conninfo.conninfo_to_dict(args[0], **{
        key: options[key] for key in ("sslmode", "sslrootcert")
    })
    assert params["sslmode"] == "verify-full"
    assert params["sslrootcert"] == expected
    if expected == certifi.where():
        assert ssl.create_default_context(cafile=expected).get_ca_certs()
