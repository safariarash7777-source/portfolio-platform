"""Runs over SSH on the database host. Credentials stay with the relay."""
import json
import os
import pathlib
import subprocess
import sys
import urllib.parse
import urllib.request

request = json.load(sys.stdin)
disk = os.statvfs("/srv/compact-primary-copy")
if disk.f_bavail * disk.f_frsize < 96 * 1024**2:
    raise SystemExit("storage reserve reached")

def query(sql):
    output = subprocess.check_output(["docker", "exec", "compact-current-db", "psql",
        "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-c", sql])
    return [json.loads(line) for line in output.splitlines()]

projection = """select f.id,f.symbol as l18,f.company_name as l30,f.title,
    f.report_code as code,f.publish_date as date_publish,f.link,f.link_pdf,f.link_excel from codal_feed f"""
if request["action"] == "list":
    held, = query("""select to_json(coalesce((payload->>'sourceHoldUntil')::bigint,0)
        > extract(epoch from now())*1000) from ir_market_snapshots where key='codal_engine_state'""")
    if held:
        raise SystemExit("publisher hold active")
    ignored = request.get("ignored", [])
    if len(ignored) > 3000 or not all(type(i) is int and i > 0 for i in ignored):
        raise ValueError("invalid exclusions")
    excluded = ",".join(map(str, ignored)) or "0"
    sql = projection + f""" where f.category in ('ماهانه','صورت مالی')
       and (translate(f.report_code,'۰۱۲۳۴۵۶۷۸۹','0123456789') in ('ن-30','ن-10')
            or coalesce(trim(f.report_code),'')='')
       and f.id not in ({excluded}) and f.link like 'https://codal.ir/%'
       and not exists (select 1 from codal_reports r where r.symbol=f.symbol
         and r.source_url in (f.link||'#pv2', f.link||'#pv3') and r.data is not null)
       """
    cursor = request.get("archiveCursor", 0)
    if type(cursor) is not int or cursor < 0:
        raise ValueError("invalid archive cursor")
    latest = query("select row_to_json(t) from (" + sql + " order by f.id desc limit 6)t")
    fresh = latest[:4]
    skip = ",".join(str(r["id"]) for r in fresh) or "0"
    older = sql + f" and f.id not in ({skip})"
    def archive_batch(condition, limit):
        return query("select row_to_json(t) from (" + older + condition +
                     f" order by f.id asc limit {limit})t")
    archive = archive_batch(f" and f.id > {cursor}", 2)
    if len(archive) < 2 and cursor:
        archive += archive_batch(f" and f.id <= {cursor}", 2-len(archive))
    for record in archive:
        record["archive"] = True
    seen = {r["id"] for r in fresh + archive}
    print(json.dumps((fresh + archive + [r for r in latest if r["id"] not in seen])[:6]))
else:
    row = request["row"]
    filing_id = request["id"]
    if type(filing_id) is not int or request["action"] != "store":
        raise ValueError("invalid filing")
    source, = query("select row_to_json(t) from (" + projection + f" where f.id={filing_id})t")
    if (row["symbol"] != source["l18"] or row["title"] != source["title"] or
        row["raw"]["link_excel"] != source["link_excel"] or
        row["source_url"] not in [source["link"]+"#pv2",source["link"]+"#pv3"]):
        raise ValueError("filing mismatch")
    pid = subprocess.check_output(["systemctl","show","compact-relay","-p","MainPID","--value"]).decode().strip()
    env = dict(x.split("=",1) for x in pathlib.Path("/proc/"+pid+"/environ").read_bytes().decode().split("\0") if "=" in x)
    token = env["SUPABASE_SERVICE_ROLE_KEY"]
    base = env["SUPABASE_URL"].rstrip("/")+"/rest/v1/codal_reports?"
    headers = {"Authorization":"Bearer "+token,"apikey":token,"Content-Type":"application/json",
        "Prefer":"resolution=ignore-duplicates,return=minimal"}
    urllib.request.urlopen(urllib.request.Request(base+"on_conflict=source_url",
        data=json.dumps([row]).encode(),headers=headers),timeout=25).close()
    filters = {"source_url":"eq."+row["source_url"],"symbol":"eq."+row["symbol"],"select":"id,data"}
    with urllib.request.urlopen(urllib.request.Request(base+urllib.parse.urlencode(filters),headers=headers),timeout=20) as response:
        stored, = json.load(response)
    if stored["data"] != row["data"]:
        raise ValueError("stored report differs")
    print(json.dumps({"id":stored["id"]}))

