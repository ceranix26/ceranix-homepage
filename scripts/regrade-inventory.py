"""Regrade a public CERANIX snapshot from private, same-date on-hand quantities."""

import argparse
import csv
import datetime
import json
import re
from pathlib import Path


def grade(quantity):
    for threshold, level in ((30000, "A"), (1000, "1,000+"), (500, "500+"), (100, "100+")):
        if quantity >= threshold:
            return level
    return "소량"


def regrade(snapshot, balances):
    if snapshot.get("company") != "ceranix":
        raise ValueError("The public snapshot must belong to CERANIX.")
    base_date = snapshot.get("baseDate", "")
    if not re.fullmatch(r"\d{8}", base_date):
        raise ValueError("The base date must be YYYYMMDD.")
    datetime.datetime.strptime(base_date, "%Y%m%d")
    items = snapshot.get("items")
    if not isinstance(items, dict):
        raise ValueError("The public snapshot must include an items object.")

    quantities = {}
    for row in balances:
        part = row["PartNumber"]
        if part not in items:
            continue
        if row["Company"].strip().casefold() != "ceranix" or row["BaseDate"] != base_date:
            raise ValueError("Quantity rows must belong to CERANIX and match the public base date.")
        if part in quantities:
            raise ValueError("Supply one total on-hand quantity per public part number.")
        quantities[part] = int(row["OnHandQuantity"])

    if items.keys() - quantities.keys():
        raise ValueError("Some public part numbers lack a confirmed quantity.")
    return {"company": "ceranix", "baseDate": base_date, "items": {
        part: grade(quantities[part]) for part in items if quantities[part] > 0
    }}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("public_snapshot", type=Path)
    parser.add_argument("private_csv", type=Path,
                        help="CSV columns: Company,BaseDate,PartNumber,OnHandQuantity.")
    parser.add_argument("output", type=Path, help="New public JSON file; exact counts are omitted.")
    args = parser.parse_args()
    try:
        snapshot = json.loads(args.public_snapshot.read_text(encoding="utf-8-sig"))
        with args.private_csv.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            required = {"Company", "BaseDate", "PartNumber", "OnHandQuantity"}
            if not required.issubset(reader.fieldnames or ()):
                raise ValueError("The private CSV is missing required columns.")
            result = regrade(snapshot, reader)
        with args.output.open("x", encoding="utf-8") as handle:
            handle.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        print(f'{len(result["items"])} in-stock parts, {list(result["items"].values()).count("A")} grade A')
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
