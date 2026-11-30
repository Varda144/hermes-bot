#!/usr/bin/env python3
"""Upload a built APK into MT Manager's MCP home on the device."""
import argparse
import hashlib
import os

from mcp_client import MCPClient


def upload(client, local_path, remote_name, chunk=1 << 20):
    digest = hashlib.sha256()
    with open(local_path, "rb") as f:
        first = f.read(chunk)
        digest.update(first)
        target_version = "missing"
        res = client.call("mt_file_write_bytes", {
            "path": remote_name,
            "targetVersion": target_version,
            "hex": first.hex(),
        })
        if not res.get("ok"):
            raise RuntimeError(f"create failed: {res.get('error')}")
        target_version = res["data"]["targetVersion"]
        offset = len(first)
        while True:
            block = f.read(chunk)
            if not block:
                break
            digest.update(block)
            res = client.call("mt_file_write_bytes", {
                "path": remote_name,
                "targetVersion": target_version,
                "hex": block.hex(),
            })
            if not res.get("ok"):
                raise RuntimeError(f"write failed at {offset}: {res.get('error')}")
            target_version = res["data"]["targetVersion"]
            offset += len(block)
            print(f"{offset} bytes written", flush=True)
    stat = client.call("mt_file_stat", {"path": remote_name})
    return {"size": offset, "sha256": digest.hexdigest(), "stat": stat.get("data")}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--apk", default="/root/My-Bot/hermes-clone/app-debug.apk")
    ap.add_argument("--remote", default="HermesBot-debug.apk")
    args = ap.parse_args()
    c = MCPClient()
    c.initialize()
    print(upload(c, args.apk, args.remote))
