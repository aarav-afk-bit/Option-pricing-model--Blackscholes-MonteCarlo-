"""Loading one expiry of the live NSE chain as a calibration Market."""

from datetime import datetime
from zoneinfo import ZoneInfo

from montecarlo.calibrate import prepare, select_quotes
from nse_client import nse_client

IST = ZoneInfo("Asia/Kolkata")


class ChainUnavailable(RuntimeError):
    """NSE could not be reached or returned no usable data (HTTP 502)."""


def parse_expiry(expiry):
    """DD-Mon-YYYY -> date; ValueError if malformed."""
    return datetime.strptime(expiry or "", "%d-%b-%Y").date()


def days_to(expiry_date):
    """Calendar days to expiry, counting today (the convention of /api/analyze)."""
    return max((expiry_date - datetime.now(IST).date()).days, 0) + 1


def load_rows(symbol, expiry):
    """(spot, chain rows of that expiry) from NSE."""
    try:
        raw = nse_client.get_option_chain(symbol, expiry=expiry)
    except RuntimeError as exc:
        raise ChainUnavailable(f"could not fetch live NSE data: {exc}") from exc
    records = raw.get("records", {})
    spot = records.get("underlyingValue")
    if not spot:
        raise ChainUnavailable("NSE did not return an underlying price for this symbol")
    return float(spot), [row for row in records.get("data", []) if row.get("expiryDate") == expiry]


def load_market(symbol, expiry, rate, div):
    """(Market, spot, rows, days) for one expiry. ValueError when too few liquid quotes."""
    expiry_date = parse_expiry(expiry)
    spot, rows = load_rows(symbol, expiry)
    days = days_to(expiry_date)
    return prepare(select_quotes(rows, spot), spot, days / 365, rate, div), spot, rows, days
