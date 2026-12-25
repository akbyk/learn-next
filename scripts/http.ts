import { request } from "node:http";
import type { Http } from "../src/ollama";

// Not fetch: Node's gives up when an answer takes over 5 minutes, which can happen on a CPU.
export const http: Http = ({ url, method, headers, body }) =>
	new Promise((resolve, reject) => {
		const req = request(url, { method, headers }, (res) => {
			let text = "";
			res.setEncoding("utf8");
			res.on("data", (chunk: string) => (text += chunk));
			res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
			res.on("error", reject);
		});
		req.on("error", reject);
		req.end(body);
	});
