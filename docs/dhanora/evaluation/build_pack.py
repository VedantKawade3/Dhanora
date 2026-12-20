"""Build a deterministic reviewer ZIP using an explicit allowlist of inputs."""

import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent


def shop_records(demo):
    seed = demo["trustedSeed"]
    payment = demo["completedSnapshot"]["invoiceDetailsById"][
        seed["historicalPaidInvoiceId"]
    ]
    historical = payment["invoice"]
    historical_order = payment["purchaseOrder"]["id"]
    suppliers = {supplier["id"]: supplier for supplier in seed["suppliers"]}
    rows = [
        f'{demo["merchant"]["name"]} | 7–13 December 2026 | Sandbox',
        f'Weekly limit INR {demo["sandboxMandate"]["weeklyLimitPaise"] / 100:,.2f}',
        f'Prior week paid | {historical["supplierName"]} | {historical["invoiceNumber"]}'
        f' | {historical_order} | INR {historical["amountPaise"] / 100:,.2f}',
        "",
        "Supplier | Verified payee | Purchase order | Expected INR",
    ]
    orders = sorted(
        seed["purchaseOrders"], key=lambda order: suppliers[order["supplierId"]]["name"]
    )
    for po in orders:
        supplier = suppliers[po["supplierId"]]
        rows.append(
            f'{supplier["name"]} | {supplier["verifiedDestinationRef"]}'
            f' | {po["id"]} | {po["expectedPaise"] / 100:,.2f}'
        )
    return "\n".join(rows) + "\n"


def build(path):
    demo = json.loads((HERE.parent / "shared/demo.json").read_text())
    with ZipFile(path, "w") as packet:
        packet.writestr(ZipInfo("shop-records.txt"), shop_records(demo))
        for file in ["reviewer-instructions.md", "manual-review.csv"]:
            packet.writestr(ZipInfo(file), (HERE / file).read_bytes())
        for i in range(1, 8):
            file = f"documents/E{i:02d}." + ("png" if i == 1 else "pdf")
            packet.writestr(ZipInfo(file), (HERE / file).read_bytes())


if __name__ == "__main__":
    build(HERE / "reviewer-pack.zip")
