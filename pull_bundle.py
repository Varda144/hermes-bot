#!/usr/bin/env python3
"""Pull a file from MT MCP to the host in bounded chunks."""
import argparse
import hashlib
import time

from mcp_client import MCPClient


def pull(client, remote_path, local_path, chunk=65536):
    target_version = ""
    offset = 0
    digest = hashlib.sha256()
    started = time.time()
    with open(local_path, "wb") as out:
        while True:
            res = client.call("mt_file_read_bytes", {
                "path": remote_path,
                "targetVersion": target_version,
                "byteOffset": offset,
                "maxBytes": chunk,
            })
            if not res.get("ok"):
                raise RuntimeError(f"read failed at {offset}: {res.get('error')}")
            data = res["data"]
            hexdata = data["hex"]
            raw = bytes.fromhex(hexdata)
            if not raw:
                raise RuntimeError(f"empty chunk at {offset}")
            out.write(raw)
            digest.update(raw)
            target_version = data["targetVersion"]
            offset = data["nextByteOffset"]
            total = data["totalBytes"]
            if offset % (chunk * 32) == 0 or not data["hasMore"]:
                print(f"{offset}/{total} bytes ({offset * 100 // total}%)", flush=True)
            if not data["hasMore"]:
                break
    return offset, digest.hexdigest(), time.time() - started


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--remote", default="Grok Bot_1.27.0.apks")
    ap.add_argument("--out", default="/root/My-Bot/hermes-clone/Grok Bot_1.27.0.apks")
    args = ap.parse_args()
    c = MCPClient()
    c.initialize()
    size, sha, elapsed = pull(c, args.remote, args.out)
    print(f"DONE size={size} sha256={sha} elapsed={elapsed:.1f}s")
