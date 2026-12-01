"""Deterministic Dev publication gates; never push or contact a merchant."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile
from urllib.parse import quote

spec=importlib.util.spec_from_file_location("publication",Path(__file__).resolve().parents[1]/"launcher/tools/publication.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
COMMIT="a"*40
RUN=42
PREFIX="rewards-companion-0.6.1-dev-"+COMMIT[:12]
ASSETS={"bookmarklet":PREFIX+"-bookmarklet.txt","source":PREFIX+"-bookmarklet.js","extension":PREFIX+"-extension.zip"}

def archive(files):
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,"w") as z:
        for key,value in files.items():z.writestr(key,value)
    return buf.getvalue()
def fixture():
    build={"schema":"rewards.development-package/2","channel":"development","status":"development-only; not live accepted","commit":COMMIT,"version":"0.6.1","rollbackBaseline":m.BASELINE,"assets":ASSETS}
    marker=f'<header data-build-version="0.6.1" data-build-commit="{COMMIT}"><h1>Rewards Companion</h1></header>'
    source=("(()=>{\nwindow.fixture=true;\nlaunchBookmarklet("+json.dumps(marker,separators=(",",":"))+","+json.dumps("")+");\n})();").encode()
    manifest={"manifest_version":3,"version":"0.6.1","version_name":"0.6.1 development candidate",
              "background":{"service_worker":"background.js"},"side_panel":{"default_path":"index.html"},
              "icons":{"16":"icons/icon16.png"},"action":{"default_icon":{"16":"icons/icon16.png"}},
              "content_scripts":[{"js":["discovery/content.js"]}]}
    runtime={"background.js","index.html","icons/icon16.png","discovery/content.js",
             "core/campaigns.js","core/codec.js","core/public-catalog.js","ui/components.js","ui/workspace.js",
             "ui/views/workspace-queue.js","ui/views/workspace-rewards.js","ui/views/workspace-campaigns.js",
             "ui/views/workspace-settings.js","ui/live.js","ui/tokens.css","ui/components.css"}
    ext={n:b"fixture" for n in runtime};ext["manifest.json"]=m.json_bytes(manifest);ext["index.html"]=marker.encode()
    files={"build.json":m.json_bytes(build),"install.html":b"fixture","native-acceptance.md":b"fixture",
           ASSETS["bookmarklet"]:("javascript:"+quote(source.decode(),safe="")+"\n").encode(),ASSETS["source"]:source,
           ASSETS["extension"]:archive(ext)}
    files["SHA256SUMS.txt"]="".join(m.digest(v)+"  "+k+"\n" for k,v in files.items()).encode()
    data=archive(files)
    run={"id":RUN,"head_sha":COMMIT,"head_branch":"companion-dev","event":"push","status":"completed","conclusion":"success","path":".github/workflows/companion-browser.yml","repository":{"full_name":m.REPO},"head_repository":{"full_name":m.REPO}}
    art={"id":43,"name":"companion-development-"+COMMIT,"expired":False,"workflow_run":{"id":RUN,"head_sha":COMMIT,"head_branch":"companion-dev"},"size_in_bytes":len(data),"digest":"sha256:"+m.digest(data)}
    return data,run,art,files

class PublicationTests(unittest.TestCase):
    def test_exact_run(self):
        data,run,art,_=fixture()
        m.check_run(run,art,COMMIT,RUN)
        for bad in ({"conclusion":"failure"},{"head_branch":"main"},{"head_sha":"b"*40},{"event":"pull_request"},{"path":"other.yml"},{"head_repository":{"full_name":"fork/rewards"}}):
            with self.assertRaises(ValueError):m.check_run({**run,**bad},art,COMMIT,RUN)
        for bad in ({"expired":True},{"digest":""},{"name":"wrong"},{"size_in_bytes":m.LIMIT+1},{"id":True},{"id":0},{"id":"43"}):
            with self.assertRaises(ValueError):m.check_run(run,{**art,**bad},COMMIT,RUN)
    def test_integrity(self):
        data,run,art,files=fixture()
        c,s=m.unpack(data,COMMIT,m.digest(data))
        self.assertEqual(c["sha256"],m.digest(s));m.verify_entry(c,"dev")
        with self.assertRaises(ValueError):m.unpack(data+b"X",COMMIT,m.digest(data))
        with self.assertRaises(ValueError):m.unpack(data,"b"*40,m.digest(data))
        for changed in ({**files,ASSETS["source"]:b"tampered"},{**files,"extra":b"x"}):
            blob=archive(changed)
            with self.assertRaises(ValueError):m.unpack(blob,COMMIT,m.digest(blob))
        with self.assertRaises(ValueError):m.verify_entry({**c,"path":"companion/launcher/releases/../../../secret"},"dev")
        with self.assertRaises(ValueError):m.verify_entry({**c,"package":""},"dev")
        for key,value in ((ASSETS["bookmarklet"],b"javascript:wrong\n"),("build.json",m.json_bytes({**m.load(files["build.json"]),"rollbackBaseline":"wrong"}))):
            changed={**files,key:value}
            changed["SHA256SUMS.txt"]="".join(m.digest(v)+"  "+k+"\n" for k,v in changed.items() if k!="SHA256SUMS.txt").encode()
            blob=archive(changed)
            with self.assertRaises(ValueError):m.unpack(blob,COMMIT,m.digest(blob))
    def test_embedded_identity(self):
        data,run,art,files=fixture()
        def repackage(changed, *, historical=False):
            changed={**changed}
            changed["SHA256SUMS.txt"]="".join(m.digest(v)+"  "+k+"\n" for k,v in changed.items() if k!="SHA256SUMS.txt").encode()
            blob=archive(changed)
            return m.unpack(blob,COMMIT,m.digest(blob),verify_historical=historical)
        with zipfile.ZipFile(io.BytesIO(files[ASSETS["extension"]])) as z:
            ext={n:z.read(n) for n in z.namelist()}
        panel=ext["index.html"]
        for bad in (b"<header></header>",panel.replace(COMMIT.encode(),b"b"*40),
                    panel.replace(b'0.6.1',b'0.6.2'),panel+panel,b"<template>"+panel+b"</template>",
                    panel.replace(b'data-build-version=',b'data-build-version="0.6.1" data-build-version=')):
            with self.subTest(panel=bad):
                with self.assertRaises(ValueError):repackage({**files,ASSETS["extension"]:archive({**ext,"index.html":bad})})
        source=files[ASSETS["source"]]
        for bad in (b"window.fixture=true;",source.replace(COMMIT.encode(),b"b"*40),
                    source.replace(b'0.6.1',b'0.6.2'),
                    source.replace(b"launchBookmarklet(",b"otherFunction("),
                    source.replace(b"launchBookmarklet(",b"// launchBookmarklet("),
                    source.replace(b"<header ",b"<div ").replace(b"</header>",b"</div>")):
            # A missing/wrong marker must fail even with internally consistent hashes/URL.
            with self.subTest(source=bad):
                with self.assertRaises(ValueError):
                    repackage({**files,ASSETS["source"]:bad,ASSETS["bookmarklet"]:("javascript:"+quote(bad.decode(),safe="")+"\n").encode()},historical=True)
        print("D3 embedded identity rejection cases PASS",flush=True)
    def test_historical_exact_only(self):
        repo=Path(__file__).resolve().parents[2]
        record=repo/"companion/launcher/releases/0.6.0-dev-de3cb5d39410/publication.json"
        evidence=m.read_evidence(record)
        candidate=evidence["candidate"]
        data=(repo/candidate["package"]).read_bytes()
        self.assertEqual((evidence["commit"],m.digest(data)),m.HISTORICAL)
        self.assertEqual(m.unpack(data,evidence["commit"],candidate["packageSha256"],verify_historical=True)[0],candidate)
        with self.assertRaises(ValueError):m.unpack(data,evidence["commit"],candidate["packageSha256"])
        with zipfile.ZipFile(io.BytesIO(data)) as z:files={n:z.read(n) for n in z.namelist()}
        altered=archive(files)
        self.assertNotEqual(m.digest(altered),candidate["packageSha256"])
        with self.assertRaises(ValueError):m.unpack(altered,evidence["commit"],m.digest(altered),verify_historical=True)
        print("Historical exact archive compatibility PASS; no prepare/activate exemption",flush=True)
    def test_maintenance_pin_and_staged_bytes(self):
        source_repo=Path(__file__).resolve().parents[2]
        actual=(source_repo/m.MAINTENANCE["path"]).read_bytes()
        self.assertEqual(m.digest(actual),m.MAINTENANCE["sha256"])
        import hashlib
        self.assertEqual(hashlib.sha1(b"blob "+str(len(actual)).encode()+b"\0"+actual).hexdigest(),m.MAINTENANCE_BLOB)
        current=m.load((source_repo/(m.BASE+"channels.json")).read_bytes())
        with tempfile.TemporaryDirectory() as folder:
            repo=Path(folder)
            for path in m.FROZEN:
                dest=repo/path;dest.parent.mkdir(parents=True,exist_ok=True)
                dest.write_bytes((source_repo/path).read_bytes())
            target=repo/(m.BASE+"channels.json")
            dest=repo/m.MAINTENANCE["path"];dest.parent.mkdir(parents=True,exist_ok=True)
            def pointer(pin):target.write_bytes(m.json_bytes({**current,"stable":pin}))
            pointer(m.STABLE);self.assertEqual(m.manifest(repo)["stable"],m.STABLE)
            pointer(m.MAINTENANCE)
            with self.assertRaises(ValueError):m.manifest(repo)
            dest.write_bytes(actual);self.assertEqual(m.manifest(repo)["stable"],m.MAINTENANCE)
            for bad in ({**m.MAINTENANCE,"sha256":"0"*64},{**m.MAINTENANCE,"path":m.STABLE["path"]},{**m.MAINTENANCE,"version":"15.2"},{**m.MAINTENANCE,"extra":True}):
                pointer(bad)
                with self.assertRaises(ValueError):m.manifest(repo)
            pointer(m.STABLE);self.assertEqual(m.manifest(repo)["stable"],m.STABLE)
            dest.write_bytes(actual+b" ")
            with self.assertRaises(ValueError):m.manifest(repo)
            pointer(m.MAINTENANCE)
            with self.assertRaises(ValueError):m.manifest(repo)
        # Existing hosted verifier includes the staged exact source even when the pointer is v15.
        with patch.object(m,"hosted") as hosted:
            m.verify(source_repo,0)
            hosted.assert_any_call(m.MAINTENANCE["path"],m.MAINTENANCE["sha256"])
        print("v15.1 exact staged blob, pin and hosted verification PASS",flush=True)
    def test_correction_pin_and_prior_rollback(self):
        source_repo=Path(__file__).resolve().parents[2]
        import hashlib
        actual=(source_repo/m.CORRECTION["path"]).read_bytes()
        self.assertEqual(m.digest(actual),m.CORRECTION["sha256"])
        self.assertEqual(hashlib.sha1(b"blob "+str(len(actual)).encode()+b"\0"+actual).hexdigest(),m.CORRECTION_BLOB)
        current=m.load((source_repo/(m.BASE+"channels.json")).read_bytes())
        with tempfile.TemporaryDirectory() as folder:
            repo=Path(folder)
            for path in m.FROZEN:
                dest=repo/path;dest.parent.mkdir(parents=True,exist_ok=True)
                dest.write_bytes((source_repo/path).read_bytes())
            target=repo/(m.BASE+"channels.json")
            prior=repo/m.MAINTENANCE["path"];prior.parent.mkdir(parents=True,exist_ok=True)
            prior_bytes=(source_repo/m.MAINTENANCE["path"]).read_bytes();prior.write_bytes(prior_bytes)
            dest=repo/m.CORRECTION["path"];dest.parent.mkdir(parents=True,exist_ok=True)
            def pointer(pin):target.write_bytes(m.json_bytes({**current,"stable":pin}))
            pointer(m.MAINTENANCE);self.assertEqual(m.manifest(repo)["stable"],m.MAINTENANCE)
            pointer(m.CORRECTION)
            with self.assertRaises(ValueError):m.manifest(repo)
            dest.write_bytes(actual)
            for pin in (m.CORRECTION,m.MAINTENANCE,m.STABLE):
                pointer(pin);self.assertEqual(m.manifest(repo)["stable"],pin)
            for bad in ({**m.CORRECTION,"sha256":"0"*64},{**m.CORRECTION,"path":m.MAINTENANCE["path"]},{**m.CORRECTION,"version":"15.3"},{**m.CORRECTION,"extra":True}):
                pointer(bad)
                with self.assertRaises(ValueError):m.manifest(repo)
            for pin in (m.CORRECTION,m.MAINTENANCE,m.STABLE):
                pointer(pin);dest.write_bytes(actual+b" ")
                with self.assertRaises(ValueError):m.manifest(repo)
                dest.write_bytes(actual);prior.unlink()
                with self.assertRaises(ValueError):m.manifest(repo)
                prior.write_bytes(prior_bytes+b" ")
                with self.assertRaises(ValueError):m.manifest(repo)
                prior.write_bytes(prior_bytes)
        with patch.object(m,"hosted") as hosted:
            m.verify(source_repo,0)
            for pin in (m.MAINTENANCE,m.CORRECTION):hosted.assert_any_call(pin["path"],pin["sha256"])
        print("v15.2 exact staged blob, all pins and prior rollback integrity PASS",flush=True)
    def assert_successor_pin_and_prior_rollback(self, successor, blob, prior_pins):
        source_repo=Path(__file__).resolve().parents[2]
        import hashlib
        actual=(source_repo/successor["path"]).read_bytes()
        self.assertEqual(m.digest(actual),successor["sha256"])
        self.assertEqual(hashlib.sha1(b"blob "+str(len(actual)).encode()+b"\0"+actual).hexdigest(),blob)
        current=m.load((source_repo/(m.BASE+"channels.json")).read_bytes())
        with tempfile.TemporaryDirectory() as folder:
            repo=Path(folder)
            for path in m.FROZEN:
                dest=repo/path;dest.parent.mkdir(parents=True,exist_ok=True)
                dest.write_bytes((source_repo/path).read_bytes())
            target=repo/(m.BASE+"channels.json")
            for pin in prior_pins:
                prior=repo/pin["path"];prior.parent.mkdir(parents=True,exist_ok=True)
                prior.write_bytes((source_repo/pin["path"]).read_bytes())
            dest=repo/successor["path"];dest.parent.mkdir(parents=True,exist_ok=True)
            def pointer(pin):target.write_bytes(m.json_bytes({**current,"stable":pin}))
            pointer(prior_pins[-1]);self.assertEqual(m.manifest(repo)["stable"],prior_pins[-1])
            pointer(successor)
            with self.assertRaises(ValueError):m.manifest(repo)
            dest.write_bytes(actual)
            for pin in (successor,*reversed(prior_pins),m.STABLE):
                pointer(pin);self.assertEqual(m.manifest(repo)["stable"],pin)
            for bad in ({**successor,"sha256":"0"*64},{**successor,"path":prior_pins[-1]["path"]},{**successor,"version":"99.99"},{**successor,"extra":True}):
                pointer(bad)
                with self.assertRaises(ValueError):m.manifest(repo)
            for pin in (successor,*reversed(prior_pins),m.STABLE):
                pointer(pin);dest.write_bytes(actual+b" ")
                with self.assertRaises(ValueError):m.manifest(repo)
                dest.write_bytes(actual)
                for fixed in prior_pins:
                    prior=repo/fixed["path"];prior_bytes=prior.read_bytes();prior.unlink()
                    with self.assertRaises(ValueError):m.manifest(repo)
                    prior.write_bytes(prior_bytes+b" ")
                    with self.assertRaises(ValueError):m.manifest(repo)
                    prior.write_bytes(prior_bytes)
        with patch.object(m,"hosted") as hosted:
            m.verify(source_repo,0)
            for pin in (*prior_pins,successor):hosted.assert_any_call(pin["path"],pin["sha256"])
        print(f"v{successor['version']} exact staged blob, prior pins and hosted verification PASS",flush=True)
    def test_hotfix_pin_and_prior_rollback(self):
        self.assert_successor_pin_and_prior_rollback(m.HOTFIX,m.HOTFIX_BLOB,(m.MAINTENANCE,m.CORRECTION))
    def test_recovery_pin_and_prior_rollback(self):
        self.assert_successor_pin_and_prior_rollback(m.RECOVERY,m.RECOVERY_BLOB,(m.MAINTENANCE,m.CORRECTION,m.HOTFIX))
    def test_resume_pin_and_prior_rollback(self):
        self.assert_successor_pin_and_prior_rollback(m.RESUME,m.RESUME_BLOB,(m.MAINTENANCE,m.CORRECTION,m.HOTFIX,m.RECOVERY))
    def test_testing_catalog(self):
        repo=Path(__file__).resolve().parents[2]
        entries=m.testing_catalog(repo)
        current=m.manifest(repo)
        self.assertGreaterEqual(len(entries),4)
        paths=[*m.FROZEN,m.BASE+"channels.json",m.CATALOG,*(p["path"] for p in (m.MAINTENANCE,m.CORRECTION,m.HOTFIX,m.RECOVERY,m.RESUME)),*(p for e in entries for p in m.testing_paths(e["version"]))]
        with tempfile.TemporaryDirectory() as folder:
            copy=Path(folder)
            for p in paths:
                dest=copy/p;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes((repo/p).read_bytes())
            self.assertEqual(m.manifest(copy),current)
            target=copy/(m.BASE+"channels.json")
            for e in entries:
                target.write_bytes(m.json_bytes({**current,"stable":{"version":e["version"],"path":m.testing_paths(e["version"])[0],"sha256":e["sha256"]}}))
                with self.assertRaises(ValueError):m.manifest(copy)
            target.write_bytes(m.json_bytes(current))
            for p in [m.CATALOG,m.RESUME["path"],*(p for e in entries for p in m.testing_paths(e["version"]))]:
                dest=copy/p;saved=dest.read_bytes()
                dest.write_bytes(saved+b"tampered")
                with self.assertRaises(ValueError):m.manifest(copy)
                dest.write_bytes(saved)
                dest.unlink()
                with self.assertRaises(ValueError):m.manifest(copy)
                dest.write_bytes(saved)
            version="15."+str(len(entries)+6)
            source=b"window.fixture=true;"
            e=m.new_testing_entry(version,COMMIT,RUN,"b"*40,source)
            b,h=m.render_testing(version,e["sha256"],COMMIT)
            for p,data in zip(m.testing_paths(version),(source,b,h)):
                dest=copy/p;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(data)
            (copy/m.CATALOG).write_bytes(m.json_bytes({"schema":1,"releases":[*entries,e]}))
            self.assertEqual(m.manifest(copy),current)
            tampered=b.replace(b"credentials:'omit'",b"credentials:'include'")
            (copy/m.testing_paths(version)[1]).write_bytes(tampered)
            (copy/m.CATALOG).write_bytes(m.json_bytes({"schema":1,"releases":[*entries,{**e,"bookmarkletSha256":m.digest(tampered)}]}))
            with self.assertRaises(ValueError):m.manifest(copy)
        with patch.object(m,"hosted") as hosted:
            m.verify(repo,0)
            for e in entries:
                for p in m.testing_paths(e["version"]):hosted.assert_any_call(p,m.digest((repo/p).read_bytes()))
            hosted.assert_any_call(m.CATALOG,m.digest((repo/m.CATALOG).read_bytes()))
        print("Catalog exact assets, rollback, deterministic new access and nonactivation PASS",flush=True)

    def test_release_scope(self):
        repo=Path(__file__).resolve().parents[2]
        old=m.testing_catalog(repo)
        e=m.new_testing_entry("15."+str(len(old)+6),COMMIT,RUN,"b"*40,b"fixture")
        new=[*old,e]
        delta={m.CATALOG:"M",**{p:"A" for p in m.testing_paths(e["version"])}}
        self.assertEqual(m.release_scope(old,new,delta),"fast")
        self.assertEqual(m.release_scope(old,new,{**delta,m.BASE+"README.md":"M"}),"fast")
        for p in (m.BASE+"loader.js",m.BASE+"channels.json",m.BASE+"tools/publication.py",".github/workflows/launcher-browser.yml","companion/tests/launcher_browser_test.py","index.html"):
            self.assertEqual(m.release_scope(old,new,{**delta,p:"M"}),"full")
        self.assertEqual(m.release_scope(old,new,{m.CATALOG:"M"}),"full")
        for bad in ([],old[:-1], [{**old[0],"sha256":"0"*64},*old[1:],e]):
            with self.assertRaises(ValueError):m.release_scope(old,bad,delta)
        with self.assertRaises(ValueError):m.release_scope(old,new,{**delta,m.testing_paths(old[0]["version"])[1]:"M"})
        print("Fast path only exact append; trust/CI/pins broader; rollback mutation rejected PASS",flush=True)

    def test_testing_evidence_and_reuse(self):
        source=b"fixture"
        e=m.new_testing_entry("15.10",COMMIT,RUN,"b"*40,source)
        run={"id":RUN,"head_sha":COMMIT,"head_branch":"companion-functional-dev","event":"push","status":"completed","conclusion":"success","path":".github/workflows/companion-browser.yml","repository":{"full_name":m.REPO},"head_repository":{"full_name":m.REPO}}
        job={"name":"browser","conclusion":"success","steps":[{"name":"Focused maintenance browser regression","conclusion":"success"}]}
        record=("Master v"+e["version"]+" acceptance "+e["commit"]+" "+e["blob"]+" "+e["sha256"]+" "+str(RUN)).encode()
        def responses(p):
            if p.startswith("compare/"):return m.json_bytes({"status":"ahead"})
            if "/jobs?" in p:return m.json_bytes({"jobs":[job]})
            return m.json_bytes(run)
        with patch.object(m,"api",side_effect=responses),patch.object(m,"remote_file",side_effect=lambda c,p:record if p.endswith("README.md") else source):
            self.assertEqual(m.check_testing_evidence(e),source)
            for key,bad in (("head_sha","c"*40),("conclusion","failure"),("head_repository",{"full_name":"fork/rewards"})):
                orig=run[key];run[key]=bad
                with self.assertRaises(ValueError):m.check_testing_evidence(e)
                run[key]=orig
            job["steps"][0]["conclusion"]="skipped"
            with self.assertRaises(ValueError):m.check_testing_evidence(e)
            job["steps"][0]["conclusion"]="success"
            with self.assertRaises(ValueError):m.check_testing_evidence({**e,"sha256":"0"*64})
        run.update(head_branch="launcher-dev",path=".github/workflows/launcher-browser.yml")
        job.update(name="launcher",steps=[{"name":"Select release scope","conclusion":"success"}])
        def reuse(p):return m.json_bytes({"jobs":[job]} if "/jobs?" in p else {"workflow_runs":[run]})
        with patch.object(m,"api",side_effect=reuse):
            self.assertTrue(m.reusable_ci(COMMIT))
            self.assertFalse(m.reusable_ci("d"*40))
            job["steps"][0]["conclusion"]="skipped"
            self.assertFalse(m.reusable_ci(COMMIT))
            job["steps"][0]["conclusion"]="success";run["conclusion"]="failure"
            self.assertFalse(m.reusable_ci(COMMIT))
        print("Exact functional acceptance and successful same-SHA CI reuse gates PASS",flush=True)

    def test_two_phase(self):
        data,run,art,_=fixture()
        old={"version":"0.6.0-dev-"+"b"*12,"path":"companion/launcher/releases/0.6.0-dev-"+"b"*12+".js","sha256":"0"*64}
        stable=m.STABLE
        current={"schema":1,"stable":stable,"dev":old}
        candidate,source=m.unpack(data,COMMIT,m.digest(data))
        real_stable=Path(__file__).resolve().parents[2]/stable["path"]
        with tempfile.TemporaryDirectory() as folder:
            repo=Path(folder)
            for path in m.FROZEN:
                dest=repo/path;dest.parent.mkdir(parents=True,exist_ok=True)
                dest.write_bytes((Path(__file__).resolve().parents[2]/path).read_bytes())
            target=repo/(m.BASE+"channels.json")
            target.parent.mkdir(parents=True,exist_ok=True)
            (target.parent/"releases").mkdir()
            target.write_bytes(m.json_bytes(current))
            def api(path):
                if path.endswith("/zip"):return data
                if "/artifacts?" in path:return m.json_bytes({"artifacts":[art]})
                if "/artifacts/" in path:return m.json_bytes(art)
                return m.json_bytes(run)
            with patch.object(m,"checkout",return_value=repo),patch.object(m,"forward"),patch.object(m,"api",side_effect=api):
                args=SimpleNamespace(commit=COMMIT,run=RUN,checkpoint="Verified synthetic checkpoint")
                m.prepare(args);self.assertEqual(m.load(target.read_bytes()),current)
                with self.assertRaises(ValueError):m.prepare(args)
                activate=SimpleNamespace(version=candidate["version"])
                record=(repo/candidate["path"]).parent/"publication.json"
                original=record.read_bytes();evidence=m.load(original)
                for bad in ({"run":True},{"artifact":"43"},{"artifact":0},{"checkpoint":""},{"checkpoint":"x"*501},{"commit":"b"*40},
                            {"candidate":{**candidate,"path":m.BASE+"releases/"+candidate["version"]+".js"}}):
                    record.write_bytes(m.json_bytes({**evidence,**bad}))
                    with self.assertRaises(ValueError):m.read_evidence(record)
                record.write_bytes(b" "* (m.EVIDENCE_LIMIT+1))
                with self.assertRaises(ValueError):m.read_evidence(record)
                record.write_bytes(m.json_bytes({**evidence,"artifact":44}))
                with patch.object(m,"hosted") as hosted:
                    with self.assertRaises(ValueError):m.activate(activate)
                    hosted.assert_not_called()
                self.assertEqual(m.load(target.read_bytes()),current)
                record.write_bytes(original)
                with patch.object(m,"hosted",side_effect=ValueError("Not hosted yet")):
                    with self.assertRaises(ValueError):m.activate(activate)
                self.assertEqual(m.load(target.read_bytes()),current)
                target.write_bytes(m.json_bytes({**current,"dev":{**old,"sha256":"1"*64}}))
                with patch.object(m,"hosted"):
                    with self.assertRaises(ValueError):m.activate(activate)
                target.write_bytes(m.json_bytes(current))
                with patch.object(m,"hosted") as hosted:m.activate(activate);self.assertEqual(hosted.call_count,len(m.FROZEN)+5)
                self.assertEqual(m.load(target.read_bytes()),{**current,"dev":candidate})
                self.assertEqual((repo/candidate["path"]).read_bytes(),source)
                target.write_bytes(m.json_bytes({**current,"stable":{**stable,"sha256":"f"*64}}))
                with self.assertRaises(ValueError):m.manifest(repo)
                # Existing Dev activation must preserve a separately activated exact maintenance pin.
                staged=repo/m.MAINTENANCE["path"];staged.parent.mkdir(parents=True,exist_ok=True)
                staged.write_bytes((Path(__file__).resolve().parents[2]/m.MAINTENANCE["path"]).read_bytes())
                maintenance_current={**current,"stable":m.MAINTENANCE}
                target.write_bytes(m.json_bytes(maintenance_current))
                with patch.object(m,"hosted") as hosted:
                    m.activate(activate)
                    hosted.assert_any_call(m.MAINTENANCE["path"],m.MAINTENANCE["sha256"])
                self.assertEqual(m.load(target.read_bytes()),{**maintenance_current,"dev":candidate})
                staged2=repo/m.CORRECTION["path"];staged2.parent.mkdir(parents=True,exist_ok=True)
                staged2.write_bytes((Path(__file__).resolve().parents[2]/m.CORRECTION["path"]).read_bytes())
                staged3=repo/m.HOTFIX["path"];staged3.parent.mkdir(parents=True,exist_ok=True)
                staged3.write_bytes((Path(__file__).resolve().parents[2]/m.HOTFIX["path"]).read_bytes())
                staged4=repo/m.RECOVERY["path"];staged4.parent.mkdir(parents=True,exist_ok=True)
                staged4.write_bytes((Path(__file__).resolve().parents[2]/m.RECOVERY["path"]).read_bytes())
                staged5=repo/m.RESUME["path"];staged5.parent.mkdir(parents=True,exist_ok=True)
                staged5.write_bytes((Path(__file__).resolve().parents[2]/m.RESUME["path"]).read_bytes())
                for pin in (m.MAINTENANCE,m.CORRECTION,m.HOTFIX,m.RECOVERY,m.RESUME,m.STABLE):
                    before={**current,"stable":pin};target.write_bytes(m.json_bytes(before))
                    with patch.object(m,"hosted") as hosted:
                        m.activate(activate)
                        for fixed in (m.MAINTENANCE,m.CORRECTION,m.HOTFIX,m.RECOVERY,m.RESUME):hosted.assert_any_call(fixed["path"],fixed["sha256"])
                    self.assertEqual(m.load(target.read_bytes()),{**before,"dev":candidate})
if __name__=="__main__":unittest.main()
