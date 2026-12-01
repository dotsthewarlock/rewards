#!/usr/bin/env python3
"""Explicit, two-phase Dev-only publication. No push, credentials or Stable promotion."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import sys
import hashlib
import io
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
import urllib.request
from urllib.parse import unquote_to_bytes
import zipfile

REPO = "dotsthewarlock/rewards"
ROOT = "https://dotsthewarlock.github.io/rewards/"
BASE = "companion/launcher/"
STABLE = {"version":"15","path":"redeem/Redeem_Prepaid_Rewards_v15.js","sha256":"23bceac57b1d72ea1e8c452ae51ac665e0db1e8a967156be5b320ec6895d62b1"}
MAINTENANCE = {"version":"15.1","path":"companion/launcher/releases/15.1/Redeem_Prepaid_Rewards_v15.1.js","sha256":"a4f4a98f047e33bd2eb1d9db575e63dd1fbad9839fbb1044e6c0d7f43049a798"}
MAINTENANCE_BLOB = "6a317f92e182df7e9fbd183ef13bb0cc04362294"
CORRECTION = {"version":"15.2","path":"companion/launcher/releases/15.2/Redeem_Prepaid_Rewards_v15.2.js","sha256":"e50fe1b7e1a7d41f6954af47c5126fdb2b5900c23546af4999586e5975a396c4"}
CORRECTION_BLOB = "31ec102fa43b427ba332338671b7a17de12c83ed"
HOTFIX = {"version":"15.3","path":"companion/launcher/releases/15.3/Redeem_Prepaid_Rewards_v15.3.js","sha256":"3c181ce33f8eb486f109833f79816df0cce154a7131e660a7c13c87cb583a97f"}
HOTFIX_BLOB = "0afb34e55e5a2ad3139e517e7209b6f81f04c43f"
RECOVERY = {"version":"15.4","path":"companion/launcher/releases/15.4/Redeem_Prepaid_Rewards_v15.4.js","sha256":"7d81e64f206d88ee6fdfa73628469110a1511027bdb4b1588d9b51a6d544af0f"}
RECOVERY_BLOB = "6db6b3fa8aff53355362d9a3e206534ce6d7cc20"
RESUME = {"version":"15.5","path":"companion/launcher/releases/15.5/Redeem_Prepaid_Rewards_v15.5.js","sha256":"82f88832b0a8713b306cb824487bbf9a6eefb2a605cdf108fce0ae5714778722"}
RESUME_BLOB = "084426b4c40d325aff7e9a512e3972443af8a12e"
LIMIT = 20 * 1024 * 1024
EVIDENCE_LIMIT = 16 * 1024
BASELINE = "0033e6f0366d4850ae13d83bea8fb934ac6d99e5"
# Historical verification only: this exact already-published archive predates embedded identity.
HISTORICAL = ("de3cb5d394100851e2a4005dc9c1e0420311cc60",
              "0d698b40f7b32f26261865243d4bdb68ab70b6214a33f17dddfd87eeda3badec")
FROZEN = {BASE+"bootstrap.txt":"c4e0820eef012ee59d857926139c5ca5db65a9204821fb58a897f64c9d3ebd2c",
          STABLE["path"]:STABLE["sha256"],"redeem/Redeem_Prepaid_Rewards.js":STABLE["sha256"],
          "redeem/Redeem_Prepaid_Rewards_loader.txt":"55f463bc77c8dbb8b8a2b590fee814c7a05160f2ac0e983848be7ee752e82bb4"}

def require(condition, message):
    if not condition:
        raise ValueError(message)
def digest(data):
    return hashlib.sha256(data).hexdigest()
def load(data):
    return json.loads(data)
def json_bytes(obj):
    return (json.dumps(obj, indent=2) + "\n").encode()
def cmd(*args):
    return subprocess.check_output(args)
def git(*args):
    return cmd("git", *args).decode().strip()
def api(path):
    return cmd("gh", "api", "--method", "GET", "repos/"+REPO+"/"+path)

def valid_id(value):
    return type(value) is int and 0<value<=2**53-1

def valid_checkpoint(value):
    return isinstance(value,str) and 0<len(value.strip()) and len(value)<=500

def check_run(run, artifact, commit, run_id):
    require(valid_id(run_id) and valid_id(artifact.get("id")), "Invalid CI evidence identifiers")
    require(re.fullmatch(r"[a-f0-9]{40}", commit), "Exact candidate SHA required")
    require(run.get("id")==run_id and run.get("head_sha")==commit and
            run.get("head_branch")=="companion-dev" and run.get("event")=="push" and
            run.get("status")=="completed" and run.get("conclusion")=="success" and
            run.get("path")==".github/workflows/companion-browser.yml" and
            run.get("repository",{}).get("full_name")==REPO and
            run.get("head_repository",{}).get("full_name")==REPO, "Candidate CI gate failed")
    require(artifact.get("name")=="companion-development-"+commit and artifact.get("expired") is False and
            artifact.get("workflow_run",{}).get("id")==run_id and
            artifact.get("workflow_run",{}).get("head_sha")==commit and
            artifact.get("workflow_run",{}).get("head_branch")=="companion-dev" and
            re.fullmatch(r"sha256:[a-f0-9]{64}",artifact.get("digest","")) and
            0<artifact.get("size_in_bytes",0)<=LIMIT, "Exact non-expired artifact required")

# Testing releases are append-only data, never channel pins.
CATALOG = BASE+"testing-catalog.json"
TEMPLATES = Path(__file__).resolve().parent
def blob_id(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()

def testing_paths(version):
    require(isinstance(version,str) and re.fullmatch(r"15\.[1-9][0-9]*",version) and int(version.split(".")[1])>=6,"Invalid testing version")
    folder=BASE+"releases/"+version+"/"
    return folder+"Redeem_Prepaid_Rewards_v"+version+".js",folder+"bookmarklet.txt",folder+"index.html"

def validate_catalog(data):
    require(isinstance(data,dict) and set(data)=={"schema","releases"} and type(data["schema"]) is int and data["schema"]==1 and isinstance(data["releases"],list) and len(data["releases"])>=4,"Invalid testing catalog")
    for i,e in enumerate(data["releases"],6):
        require(isinstance(e,dict) and set(e)=={"version","blob","sha256","commit","run","authority","bookmarkletSha256","pageSha256"} and e["version"]=="15."+str(i) and valid_id(e["run"]),"Invalid or nonsequential testing entry")
        for key in ("blob","commit","authority"):
            require(isinstance(e[key],str) and re.fullmatch(r"[a-f0-9]{40}",e[key]),"Invalid testing identity")
        for key in ("sha256","bookmarkletSha256","pageSha256"):
            require(isinstance(e[key],str) and re.fullmatch(r"[a-f0-9]{64}",e[key]),"Invalid testing digest")
    return data["releases"]

def render_testing(version, sha256, commit):
    testing_paths(version)
    require(re.fullmatch(r"[a-f0-9]{64}",sha256) and re.fullmatch(r"[a-f0-9]{40}",commit),"Invalid render identity")
    result=[]
    for name in ("testing-bookmarklet.template","testing-page.template"):
        text=(TEMPLATES/name).read_text(encoding="utf-8")
        text=text.replace("@VERSION@",version).replace("@SHA256@",sha256).replace("@COMMIT@",commit)
        require(not re.search(r"@[A-Z]+@",text),"Unresolved template token")
        result.append(text.encode("utf-8"))
    return tuple(result)

def testing_catalog(repo):
    path=repo/CATALOG
    # The old isolated Stable/Dev fixtures contain no testing releases.
    present=set()
    for folder in (repo/(BASE+"releases")).glob("15.*"):
        if folder.is_dir() and re.fullmatch(r"15\.[0-9]+",folder.name) and int(folder.name.split(".")[1])>=6:
            present.add(folder.name)
    if not path.is_file():
        require(not present,"Testing catalog missing")
        return []
    entries=validate_catalog(load(path.read_bytes()))
    require(present=={e["version"] for e in entries},"Testing directory/catalog mismatch")
    for e in entries:
        paths=testing_paths(e["version"])
        require(set(p.name for p in (repo/paths[0]).parent.iterdir())=={Path(p).name for p in paths},"Unexpected testing files")
        for p,h in zip(paths,(e["sha256"],e["bookmarkletSha256"],e["pageSha256"])):
            target=repo/p
            require(target.is_file() and not target.is_symlink() and digest(target.read_bytes())==h,"Testing asset missing or changed: "+p)
        source=(repo/paths[0]).read_bytes()
        require(0<len(source)<=200000 and blob_id(source)==e["blob"],"Testing source blob mismatch")
        source.decode("utf-8")
        if int(e["version"].split(".")[1])>=10:
            b,h=render_testing(e["version"],e["sha256"],e["commit"])
            require((repo/paths[1]).read_bytes()==b and (repo/paths[2]).read_bytes()==h,"Testing access is not deterministic")
    for pin in (MAINTENANCE,CORRECTION,HOTFIX,RECOVERY,RESUME):
        require((repo/pin["path"]).is_file() and digest((repo/pin["path"]).read_bytes())==pin["sha256"],"Testing rollback missing or changed")
    return entries

def remote_file(commit,path):
    item=load(api("contents/"+path+"?ref="+commit))
    require(item.get("type")=="file" and item.get("encoding")=="base64","Expected exact repository file")
    data=base64.b64decode("".join(item["content"].split()),validate=True)
    require(item.get("sha")==blob_id(data),"Repository blob identity mismatch")
    return data

def check_testing_evidence(e):
    """Repository-owned Master acceptance and exact successful functional CI; no build."""
    run=load(api("actions/runs/"+str(e["run"])))
    require(run.get("id")==e["run"] and run.get("head_sha")==e["commit"] and
            run.get("head_branch") in ("companion-functional-dev","companion-dev") and run.get("event")=="push" and
            run.get("path")==".github/workflows/companion-browser.yml" and run.get("status")=="completed" and run.get("conclusion")=="success" and
            run.get("repository",{}).get("full_name")==REPO and run.get("head_repository",{}).get("full_name")==REPO,"Testing functional CI identity mismatch")
    jobs=load(api("actions/runs/"+str(e["run"])+"/jobs?per_page=100"))["jobs"]
    require(any(j.get("name")=="browser" and j.get("conclusion")=="success" and any(s.get("conclusion")=="success" and s.get("name") in ("Focused maintenance browser regression","Run python companion/tests/browser_test.py") for s in j.get("steps",[])) for j in jobs),"No successful functional browser evidence")
    for left,right in ((e["commit"],e["authority"]),(e["authority"],"companion-dev")):
        relation=load(api("compare/"+left+"..."+right))
        require(relation.get("status") in ("ahead","identical"),"Acceptance ancestry mismatch")
    path="companion/maintenance/Redeem_Prepaid_Rewards_v"+e["version"]+".js"
    source=remote_file(e["commit"],path)
    require(0<len(source)<=200000 and blob_id(source)==e["blob"] and digest(source)==e["sha256"] and remote_file(e["authority"],path)==source,"Accepted source mismatch")
    record=remote_file(e["authority"],"companion/README.md").decode("utf-8")
    require(any("Master" in line and "accept" in line.lower() and all(str(e[k]) in line for k in ("version","commit","blob","sha256","run")) for line in record.splitlines()),"Missing exact Master acceptance record")
    return source

def new_testing_entry(version,commit,run,authority,source):
    b,h=render_testing(version,digest(source),commit)
    return dict(version=version,blob=blob_id(source),sha256=digest(source),commit=commit,run=run,authority=authority,bookmarkletSha256=digest(b),pageSha256=digest(h))

def prepare_testing(args):
    repo=checkout()
    manifest(repo)
    entries=testing_catalog(repo)
    require(entries and args.version=="15."+str(len(entries)+6),"Next immutable version required")
    require(all(re.fullmatch(r"[a-f0-9]{40}",s) for s in (args.commit,args.authority)) and valid_id(args.run),"Exact acceptance identifiers required")
    source=remote_file(args.commit,"companion/maintenance/Redeem_Prepaid_Rewards_v"+args.version+".js")
    entry=new_testing_entry(args.version,args.commit,args.run,args.authority,source)
    require(check_testing_evidence(entry)==source,"Accepted source changed")
    b,h=render_testing(args.version,entry["sha256"],args.commit)
    paths=testing_paths(args.version)
    folder=(repo/paths[0]).parent
    require(not folder.exists(),"Immutable version directory already exists")
    with tempfile.TemporaryDirectory(dir=folder.parent) as tmp:
        stage=Path(tmp)/"new";stage.mkdir()
        for p,data in zip(paths,(source,b,h)):(stage/Path(p).name).write_bytes(data)
        stage.rename(folder)
    target=repo/CATALOG
    tmp=target.with_suffix(".tmp")
    tmp.write_bytes(json_bytes({"schema":1,"releases":[*entries,entry]}));tmp.replace(target)
    print("Prepared exact testing source, access and catalog only:",folder)

def release_scope(old,new,changes):
    """Pure classification; no fast path for trust, tests, pin or ambiguous changes."""
    require(new[:len(old)]==old,"Prior catalog entries cannot change or disappear")
    for p,status in changes.items():
        require(not (p.startswith(BASE+"releases/") and status!="A"),"Published release assets cannot change: "+p)
    added=new[len(old):]
    if len(added)!=1:return "full"
    allowed={CATALOG:"M",**{p:"A" for p in testing_paths(added[0]["version"])}}
    meaningful={p:s for p,s in changes.items() if not p.endswith(".md") or p.startswith(BASE+"releases/")}
    return "fast" if meaningful==allowed else "full"

def git_changes(base,head):
    parts=cmd("git","diff","--name-status","--no-renames","-z",base,head).decode().split("\0")
    require(parts[-1]=="" and (len(parts)-1)%2==0,"Ambiguous release diff")
    return {parts[i+1]:parts[i] for i in range(0,len(parts)-1,2)}

def reusable_ci(head):
    runs=load(api("actions/runs?head_sha="+head+"&branch=launcher-dev&event=push&per_page=100"))["workflow_runs"]
    for run in runs:
        if not (run.get("head_sha")==head and run.get("head_branch")=="launcher-dev" and run.get("event")=="push" and
                run.get("path")==".github/workflows/launcher-browser.yml" and run.get("status")=="completed" and run.get("conclusion")=="success" and
                run.get("repository",{}).get("full_name")==REPO and run.get("head_repository",{}).get("full_name")==REPO):continue
        jobs=load(api("actions/runs/"+str(run["id"])+"/jobs?per_page=100"))["jobs"]
        if any(j.get("name")=="launcher" and j.get("conclusion")=="success" and any(s.get("name")=="Select release scope" and s.get("conclusion")=="success" for s in j.get("steps",[])) for j in jobs):
            print("Reusing exact launcher-dev CI "+str(run["id"]),file=sys.stderr)
            return True
    return False

def select_scope(args):
    started=time.monotonic()
    require(re.fullmatch(r"[a-f0-9]{40}",args.head) and re.fullmatch(r"[a-f0-9]{40}",args.base) and git("rev-parse","HEAD")==args.head,"Exact checkout/base required")
    git("merge-base","--is-ancestor",args.base,args.head)
    if args.branch=="main" and reusable_ci(args.head):
        print("reuse");return
    repo=Path(git("rev-parse","--show-toplevel"))
    manifest(repo)
    new=testing_catalog(repo)
    changes=git_changes(args.base,args.head)
    # One-time catalog migration must preserve the existing twelve hosted bytes.
    try:
        raw=cmd("git","show",args.base+":"+CATALOG)
    except subprocess.CalledProcessError:
        require(changes.get(CATALOG)=="A" and len(new)==4,"Missing previous catalog")
        for e in new:
            for p,h in zip(testing_paths(e["version"]),(e["sha256"],e["bookmarkletSha256"],e["pageSha256"])):
                require(digest(cmd("git","show",args.base+":"+p))==h,"Migration changed prior hosted bytes")
        mode="full"
        # Measure a real accepted-input evidence check without republishing v15.9.
        check_testing_evidence(new[-1])
    else:
        old=validate_catalog(load(raw))
        mode=release_scope(old,new,changes)
        for e in new[len(old):]:
            source=check_testing_evidence(e)
            require(source==(repo/testing_paths(e["version"])[0]).read_bytes(),"Release source differs from accepted bytes")
    # Main without reusable evidence still qualifies fully before hosted acceptance.
    if args.branch=="main":mode="full"
    print("Release input validation: %.2fs; mode=%s"%(time.monotonic()-started,mode),file=sys.stderr)
    print(mode)

class PanelIdentity(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.headers=[]
        self.first_tag=None
        self.in_body=False
        self.body_first=None
    def handle_starttag(self, tag, attrs):
        if self.first_tag is None:self.first_tag=tag
        if tag=="body":self.in_body=True
        elif self.in_body and self.body_first is None:self.body_first=tag
        if tag=="header":
            self.headers.append(attrs)

def verify_panel_identity(markup, version, commit):
    parser=PanelIdentity()
    parser.feed(markup)
    parser.close()
    require(len(parser.headers)==1 and (parser.body_first=="header" if parser.in_body else parser.first_tag=="header"),"Expected one leading workspace header")
    attrs=parser.headers[0]
    for name,value in (("data-build-version",version),("data-build-commit",commit)):
        require([v for k,v in attrs if k==name]==[value],"Embedded workspace identity mismatch: "+name)

def verify_bookmarklet_identity(source, version, commit):
    # The accepted builder emits a final launchBookmarklet(JSON markup,JSON CSS) call.
    # Decode the actual passed markup, not an incidental marker/comment in the bundle.
    _,sep,tail=source.decode("utf-8").rpartition("\nlaunchBookmarklet(")
    require(bool(sep),"Missing generated bookmarklet workspace")
    decoder=json.JSONDecoder()
    markup,end=decoder.raw_decode(tail)
    require(isinstance(markup,str) and tail[end:end+1]==",","Invalid bookmarklet workspace markup")
    css,finish=decoder.raw_decode(tail,end+1)
    require(isinstance(css,str) and tail[finish:]==");\n})();","Invalid generated bookmarklet tail")
    verify_panel_identity(markup,version,commit)

def unpack(data, commit, outer, *, verify_historical=False):
    require(0<len(data)<=LIMIT and digest(data)==outer, "Artifact digest mismatch")
    historical=verify_historical and (commit,outer)==HISTORICAL
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        infos=z.infolist()
        names=[i.filename for i in infos]
        require(len(names)==7 and len(set(names))==7 and sum(i.file_size for i in infos)<=LIMIT, "Unexpected archive contents")
        build=load(z.read("build.json"))
        require(build.get("schema")=="rewards.development-package/2" and build.get("channel")=="development" and
                build.get("status")=="development-only; not live accepted" and build.get("commit")==commit and
                build.get("rollbackBaseline")==BASELINE and
                re.fullmatch(r"\d+\.\d+\.\d+",build.get("version","")), "Invalid build metadata")
        version=build["version"]+"-dev-"+commit[:12]
        prefix="rewards-companion-"+version
        assets={"bookmarklet":prefix+"-bookmarklet.txt","source":prefix+"-bookmarklet.js","extension":prefix+"-extension.zip"}
        require(build.get("assets")==assets, "Versioned asset names do not match")
        expected=set(assets.values())|{"build.json","install.html","native-acceptance.md"}
        require(set(names)==expected|{"SHA256SUMS.txt"}, "Unexpected package member")
        sums={}
        for line in z.read("SHA256SUMS.txt").decode().splitlines():
            m=re.fullmatch(r"([a-f0-9]{64})  ([A-Za-z0-9._-]+)",line)
            require(m and m[2] not in sums, "Invalid checksums")
            sums[m[2]]=m[1]
        require(set(sums)==expected and all(digest(z.read(n))==sums[n] for n in expected), "Inner checksum mismatch")
        with zipfile.ZipFile(io.BytesIO(z.read(assets["extension"]))) as ext:
            members=ext.infolist()
            enames=[i.filename for i in members]
            require(len(enames)==len(set(enames)) and sum(i.file_size for i in members)<=LIMIT and
                    all(re.fullmatch(r"[A-Za-z0-9._/-]+", n) and
                        not any(part in ("",".","..") for part in n.split("/")) for n in enames),
                    "Unsafe or duplicate extension members")
            manifest=load(ext.read("manifest.json"))
            require(manifest.get("manifest_version")==3 and manifest.get("version")==build["version"] and
                    manifest.get("version_name")==build["version"]+" development candidate", "Extension metadata mismatch")
            runtime={"manifest.json",manifest["background"]["service_worker"],manifest["side_panel"]["default_path"],
                     *manifest["icons"].values(),*manifest["action"]["default_icon"].values(),
                     *(p for entry in manifest["content_scripts"] for p in entry["js"]),
                     "core/campaigns.js","core/codec.js","core/public-catalog.js","ui/components.js","ui/workspace.js",
                     "ui/views/workspace-queue.js","ui/views/workspace-rewards.js","ui/views/workspace-campaigns.js",
                     "ui/views/workspace-settings.js","ui/live.js","ui/tokens.css","ui/components.css"}
            require(set(enames)==runtime and ext.testzip() is None, "Unexpected extension runtime members")
            if not historical:
                verify_panel_identity(ext.read(manifest["side_panel"]["default_path"]).decode("utf-8"),build["version"],commit)
        source=z.read(assets["source"])
        url=z.read(assets["bookmarklet"])
        require(url.startswith(b"javascript:") and url.endswith(b"\n") and
                unquote_to_bytes(url[11:-1].decode("ascii"))==source, "Bookmarklet URL/source mismatch")
        if not historical:verify_bookmarklet_identity(source,build["version"],commit)
    folder=BASE+"releases/"+version+"/"
    candidate={"version":version,"path":folder+assets["source"],"sha256":digest(source),
               "package":folder+prefix+"-development.zip","packageSha256":outer}
    return candidate,source

def manifest(repo):
    data=load((repo/(BASE+"channels.json")).read_bytes())
    require(data.get("schema")==1 and data.get("stable") in (STABLE,MAINTENANCE,CORRECTION,HOTFIX,RECOVERY,RESUME), "Stable pin or schema changed")
    # An exact staged file is checked even before activation. Active maintenance
    # requires it; neither a missing file nor different bytes can become Stable.
    maintenance=repo/MAINTENANCE["path"]
    correction=repo/CORRECTION["path"]
    hotfix=repo/HOTFIX["path"]
    recovery=repo/RECOVERY["path"]
    resume=repo/RESUME["path"]
    if maintenance.exists() or correction.exists() or hotfix.exists() or recovery.exists() or resume.exists() or data["stable"] in (MAINTENANCE,CORRECTION,HOTFIX,RECOVERY,RESUME):
        require(maintenance.is_file() and digest(maintenance.read_bytes())==MAINTENANCE["sha256"],"Maintenance source missing or changed")
    if correction.exists() or hotfix.exists() or recovery.exists() or resume.exists() or data["stable"] in (CORRECTION,HOTFIX,RECOVERY,RESUME):
        require(correction.is_file() and digest(correction.read_bytes())==CORRECTION["sha256"],"Correction source missing or changed")
    if hotfix.exists() or recovery.exists() or resume.exists() or data["stable"] in (HOTFIX,RECOVERY,RESUME):
        require(hotfix.is_file() and digest(hotfix.read_bytes())==HOTFIX["sha256"],"Hotfix source missing or changed")
    if recovery.exists() or resume.exists() or data["stable"] in (RECOVERY,RESUME):
        require(recovery.is_file() and digest(recovery.read_bytes())==RECOVERY["sha256"],"Recovery source missing or changed")
    if resume.exists() or data["stable"]==RESUME:
        require(resume.is_file() and digest(resume.read_bytes())==RESUME["sha256"],"Resume source missing or changed")
    testing_catalog(repo)
    for path,expected in FROZEN.items():
        require(digest((repo/path).read_bytes())==expected, "Frozen artifact changed: "+path)
    verify_entry(data.get("dev",{}),"dev")
    return data

def checkout():
    repo=Path(git("rev-parse","--show-toplevel"))
    require(git("remote","get-url","origin") in
        ("https://github.com/"+REPO+".git","https://github.com/"+REPO,"git@github.com:"+REPO+".git"),
        "Wrong repository")
    require(not git("status","--porcelain"), "Use a clean isolated checkout")
    remote=git("ls-remote","origin","refs/heads/main").split()[0]
    require(git("rev-parse","HEAD")==remote, "Checkout must match current main")
    return repo

def forward(old, commit):
    require(re.fullmatch(r"[a-f0-9]{40}",commit), "Exact candidate SHA required")
    require(re.fullmatch(r"\d+\.\d+\.\d+-dev-[a-f0-9]{12}",old.get("version","")), "Invalid current Dev pointer")
    git("fetch","--no-tags","origin","companion-dev")
    git("merge-base","--is-ancestor",commit,"FETCH_HEAD")
    prior=git("rev-parse","--verify",old["version"].rsplit("-",1)[-1]+"^{commit}")
    git("merge-base","--is-ancestor",prior,commit)

def prepare(args):
    repo=checkout(); current=manifest(repo)
    require(valid_checkpoint(args.checkpoint) and valid_id(args.run), "Record bounded functional checkpoint and exact run ID")
    forward(current["dev"],args.commit)
    run=load(api("actions/runs/"+str(args.run)))
    artifacts=load(api("actions/runs/"+str(args.run)+"/artifacts?per_page=100"))["artifacts"]
    matches=[a for a in artifacts if a.get("name")=="companion-development-"+args.commit]
    require(len(matches)==1,"Expected exactly one candidate artifact")
    artifact=matches[0];check_run(run,artifact,args.commit,args.run)
    data=api("actions/artifacts/"+str(artifact["id"])+"/zip")
    candidate,source=unpack(data,args.commit,artifact["digest"].split(":")[1])
    require(candidate["version"]!=current["dev"]["version"] or candidate["sha256"]==current["dev"]["sha256"],
            "Same-version publication must preserve exact source")
    folder=(repo/candidate["path"]).parent
    require(not folder.exists(), "Immutable version directory already exists; never overwrite")
    evidence={"schema":1,"commit":args.commit,"run":args.run,"artifact":artifact["id"],
              "checkpoint":args.checkpoint,"candidate":candidate,"previousDev":current["dev"]}
    with tempfile.TemporaryDirectory(dir=folder.parent) as tmp:
        stage=Path(tmp)/"new";stage.mkdir()
        (stage/Path(candidate["path"]).name).write_bytes(source)
        (stage/Path(candidate["package"]).name).write_bytes(data)
        (stage/"publication.json").write_bytes(json_bytes(evidence))
        stage.rename(folder)
    print("Prepared immutable Dev files only:",folder)
    print("Commit and fast-forward push these files; verify hosted bytes before activate. channels.json unchanged.")

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def hosted(path, expected):
    require(re.fullmatch(r"[A-Za-z0-9._/-]+",path) and ".." not in path.split("/") and not path.startswith("/"), "Invalid hosted path")
    request=urllib.request.Request(ROOT+path,headers={"Cache-Control":"no-cache","Accept-Encoding":"identity"})
    with urllib.request.build_opener(NoRedirect()).open(request,timeout=15) as response:
        data=response.read(LIMIT+1)
    require(len(data)<=LIMIT and digest(data)==expected,"Hosted bytes mismatch: "+path)

def read_evidence(record):
    with record.open("rb") as f:
        data=f.read(EVIDENCE_LIMIT+1)
    require(len(data)<=EVIDENCE_LIMIT,"Publication evidence too large")
    evidence=load(data)
    require(isinstance(evidence,dict) and set(evidence)=={"schema","commit","run","artifact","checkpoint","candidate","previousDev"} and
            type(evidence.get("schema")) is int and evidence["schema"]==1 and
            isinstance(evidence.get("commit"),str) and re.fullmatch(r"[a-f0-9]{40}",evidence["commit"]) and
            valid_id(evidence.get("run")) and valid_id(evidence.get("artifact")) and
            valid_checkpoint(evidence.get("checkpoint")), "Invalid publication evidence reference")
    c=evidence["candidate"]
    verify_entry(c,"dev");verify_entry(evidence["previousDev"],"dev")
    require(set(c)=={"version","path","sha256","package","packageSha256"} and
            c["path"]==BASE+"releases/"+c["version"]+"/rewards-companion-"+c["version"]+"-bookmarklet.js" and
            record.parent.name==c["version"] and c["version"].endswith("-"+evidence["commit"][:12]),"Invalid publication evidence binding")
    return evidence

def activate(args):
    repo=checkout();current=manifest(repo)
    require(re.fullmatch(r"\d+\.\d+\.\d+-dev-[a-f0-9]{12}",args.version),"Invalid Dev version")
    folder=repo/(BASE+"releases/"+args.version)
    evidence=read_evidence(folder/"publication.json")
    require(evidence.get("schema")==1 and evidence["previousDev"]==current["dev"],"Dev pointer changed since preparation")
    c=evidence["candidate"];require(c["version"]==args.version,"Version mismatch")
    commit=evidence["commit"];forward(current["dev"],commit)
    artifact=load(api("actions/artifacts/"+str(evidence["artifact"])))
    require(artifact.get("id")==evidence["artifact"],"Artifact evidence reference mismatch")
    check_run(load(api("actions/runs/"+str(evidence["run"]))),artifact,commit,evidence["run"])
    expected,source=unpack((folder/("rewards-companion-"+args.version+"-development.zip")).read_bytes(),commit,artifact["digest"].split(":")[1])
    require(c==expected and (repo/c["path"]).read_bytes()==source,"Prepared files or evidence changed")
    require(c["version"]!=current["dev"]["version"] or c["sha256"]==current["dev"]["sha256"],
            "Same-version publication must preserve exact source")
    for path,expected in FROZEN.items():hosted(path,expected)
    hosted(BASE+"channels.json",digest((repo/(BASE+"channels.json")).read_bytes()))
    for pin in (MAINTENANCE,CORRECTION,HOTFIX,RECOVERY,RESUME):
        if (repo/pin["path"]).is_file():hosted(pin["path"],pin["sha256"])
    previous=current["dev"]
    for e in testing_catalog(repo):
        for p,h in zip(testing_paths(e["version"]),(e["sha256"],e["bookmarkletSha256"],e["pageSha256"])):hosted(p,h)
    hosted(previous["path"],previous["sha256"])
    if previous.get("package"):hosted(previous["package"],previous["packageSha256"])
    hosted(c["path"],c["sha256"]);hosted(c["package"],c["packageSha256"])
    hosted(str((folder/"publication.json").relative_to(repo)),digest((folder/"publication.json").read_bytes()))
    current["dev"]=c
    target=repo/(BASE+"channels.json")
    tmp=target.with_suffix(".tmp")
    tmp.write_bytes(json_bytes(current));tmp.replace(target)
    print("Dev pointer prepared. Commit only channels.json and fast-forward push; then verify hosted bytes.")

def verify_entry(c, grade):
    require(isinstance(c,dict) and isinstance(c.get("version"),str),"Invalid channel entry")
    require(re.fullmatch(r"\d+\.\d+\.\d+-"+grade+r"-[a-f0-9]{12}",c.get("version","")), "Invalid channel version")
    version=c["version"];folder=BASE+"releases/"+version+"/"
    require(c.get("path") in (BASE+"releases/"+version+".js",folder+"rewards-companion-"+version+"-bookmarklet.js") and
            re.fullmatch(r"[a-f0-9]{64}",c.get("sha256","")), "Invalid channel artifact")
    if "package" in c or "packageSha256" in c:
        require(c.get("package")==folder+"rewards-companion-"+version+"-development.zip" and
                re.fullmatch(r"[a-f0-9]{64}",c.get("packageSha256","")), "Invalid development package")
    if grade=="test":
        require(c.get("mode")=="read-only" and isinstance(c.get("purpose"),str) and 0<len(c["purpose"].strip())<=120, "Invalid Test metadata")

def verify(repo,wait):
    current=manifest(repo)
    paths=["index.html",BASE+"index.html",BASE+"bootstrap.txt",BASE+"loader.js",BASE+"channels.json",STABLE["path"],
           "redeem/Redeem_Prepaid_Rewards.js","redeem/Redeem_Prepaid_Rewards_loader.txt"]
    for pin in (MAINTENANCE,CORRECTION,HOTFIX,RECOVERY,RESUME):
        if (repo/pin["path"]).is_file():paths.append(pin["path"])
    if (repo/CATALOG).is_file():paths.append(CATALOG)
    for e in testing_catalog(repo):paths.extend(testing_paths(e["version"]))
    for name in ("dev","test"):
        c=current.get(name)
        if not c:continue
        verify_entry(c,name)
        require(c["path"].startswith(BASE+"releases/") and digest((repo/c["path"]).read_bytes())==c["sha256"],"Channel artifact mismatch")
        paths.append(c["path"])
        if c.get("package"):
            require(c["package"].startswith(BASE+"releases/") and digest((repo/c["package"]).read_bytes())==c["packageSha256"],"Package mismatch")
            paths.append(c["package"])
    # A package-bearing pointer must have an exact immutable provenance record.
    if current["dev"].get("package"):
        active_record=repo/(BASE+"releases/"+current["dev"]["version"]+"/publication.json")
        require(read_evidence(active_record)["candidate"]==current["dev"],"Active pointer/provenance mismatch")
    # Also verify staged immutable assets before their pointer is active.
    for record in sorted((repo/(BASE+"releases")).glob("*/publication.json")):
        evidence=read_evidence(record);c=evidence["candidate"]
        expected,source=unpack((repo/c["package"]).read_bytes(),evidence["commit"],c["packageSha256"],verify_historical=True)
        require(expected==c and (repo/c["path"]).read_bytes()==source,"Prepared immutable artifact mismatch")
        paths.extend([c["path"],c["package"],str(record.relative_to(repo))])
        previous=evidence["previousDev"];verify_entry(previous,"dev")
        require(digest((repo/previous["path"]).read_bytes())==previous["sha256"],"Rollback source mismatch")
        paths.append(previous["path"])
        if previous.get("package"):
            require(digest((repo/previous["package"]).read_bytes())==previous["packageSha256"],"Rollback package mismatch")
            paths.append(previous["package"])
    paths=list(dict.fromkeys(paths))
    expires=time.monotonic()+wait
    for attempt in range(100):
        try:
            expected={path:digest((repo/path).read_bytes()) for path in paths}
            with ThreadPoolExecutor(max_workers=6) as pool:
                list(pool.map(lambda p:hosted(p,expected[p]),paths))
            for path,h in expected.items():print("Hosted SHA256",h,path,flush=True)
            return
        except (OSError,ValueError) as err:
            if time.monotonic()>=expires:raise
            print("Awaiting Pages publication:",err,flush=True);time.sleep(10)
    raise ValueError("Hosted verification exhausted")

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="action",required=True)
    p=sub.add_parser("prepare");p.add_argument("--commit",required=True);p.add_argument("--run",required=True,type=int);p.add_argument("--checkpoint",required=True)
    p=sub.add_parser("activate");p.add_argument("--version",required=True)
    p=sub.add_parser("verify");p.add_argument("--wait",type=int,default=0)
    p=sub.add_parser("prepare-testing");p.add_argument("--version",required=True);p.add_argument("--commit",required=True);p.add_argument("--run",required=True,type=int);p.add_argument("--authority",required=True)
    p=sub.add_parser("scope");p.add_argument("--base",required=True);p.add_argument("--head",required=True);p.add_argument("--branch",choices=("main","launcher-dev"),required=True)
    args=parser.parse_args()
    if args.action=="prepare":prepare(args)
    elif args.action=="activate":activate(args)
    elif args.action=="prepare-testing":prepare_testing(args)
    elif args.action=="scope":select_scope(args)
    else:verify(Path(git("rev-parse","--show-toplevel")),max(0,min(args.wait,300)))
if __name__=="__main__":main()
