"""Verify a deployment using its isolated simulation. No write to the shop ledger."""

import os
from urllib.parse import urlsplit

import httpx


def check(origin, token):
    url = urlsplit(origin)
    if (
        (
            url.scheme != "https"
            and not (
                url.scheme == "http" and url.hostname in ("127.0.0.1", "localhost")
            )
        )
        or url.username
        or url.password
        or not url.hostname
        or url.query
        or url.fragment
        or url.path not in ("", "/")
    ):
        raise ValueError("Use the trusted HTTPS origin of your own deployment.")
    with httpx.Client(base_url=origin, timeout=60, follow_redirects=False) as http:
        for path in ("/", "/jar.png", "/desk", "/demo", "/admin", "/platform"):
            response = http.get(path)
            response.raise_for_status()
            expected = "image/png" if path == "/jar.png" else "text/html"
            if not response.headers.get("content-type", "").startswith(expected):
                raise RuntimeError("Wrong content type for " + path)
        route = "/api/v1/budget"
        if http.get(route).status_code != 401:
            raise RuntimeError(
                "Check the API rewrite, deployment protection, and database."
            )
        headers = {"Authorization": "Bearer " + token}
        http.get(route, headers=headers).raise_for_status()
        result = http.post("/api/v1/demo", json={"scenario": "all"}, headers=headers)
        result.raise_for_status()
        report = result.json()
        if not (
            report["passed"] == report["checked"] == 12
            and report["matched"] == report["labelled"] == 7
        ):
            raise RuntimeError("Unexpected simulation results.")
        print(
            "Static pages, API authentication, ledger and 12 isolated decisions passed."
        )


if __name__ == "__main__":
    check(os.environ["DHANORA_WEB_ORIGIN"], os.environ["DHANORA_SANDBOX_TOKEN"])
