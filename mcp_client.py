#!/usr/bin/env python3
"""Minimal MCP streamable-HTTP client for the MT MCP server."""
import json
import requests

MCP_URL = "http://10.103.186.248:8787/mcp"


class MCPClient:
    def __init__(self, url=MCP_URL):
        self.url = url
        self.session_id = None
        self.session = requests.Session()
        self.id = 0

    def _post(self, payload):
        self.id += 1
        payload = dict(payload)
        payload.setdefault("jsonrpc", "2.0")
        payload.setdefault("id", self.id)
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
        resp = self.session.post(self.url, json=payload, headers=headers, timeout=120)
        sid = resp.headers.get("Mcp-Session-Id")
        if sid:
            self.session_id = sid
        resp.raise_for_status()
        body = resp.text
        if "text/event-stream" in resp.headers.get("Content-Type", ""):
            for line in body.splitlines():
                if line.startswith("data:"):
                    body = line[5:].strip()
                    break
        if not body.strip():
            return {"result": {}, "id": payload["id"]}
        return json.loads(body)

    def initialize(self):
        result = self._post({
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "hermes-clone-analysis", "version": "1.0"},
            },
        })
        self._post({"method": "notifications/initialized", "params": {}})
        return result

    def call(self, name, arguments):
        result = self._post({
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        })
        if "error" in result:
            raise RuntimeError(result["error"])
        content = result.get("result", {}).get("content", [])
        texts = [c.get("text", "") for c in content if c.get("type") == "text"]
        joined = "\n".join(texts)
        try:
            return json.loads(joined)
        except (json.JSONDecodeError, TypeError):
            return joined


if __name__ == "__main__":
    c = MCPClient()
    print(json.dumps(c.initialize())[:600])
    print(json.dumps(c.call("mt_file_stat", {"path": "Grok Bot_1.27.0.apks"}))[:800])
