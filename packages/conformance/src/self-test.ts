import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createPartnerServer } from "./reference-server.js";
import { runConformanceSuite, type ConformanceReport, type ConformanceOptions, type WebhookDelivery } from "./runner.js";

/** Runs the suite against a new reference server and webhook receiver, both on free loopback ports. */
export async function runSelfTest(options: Pick<ConformanceOptions, "level"> = {}): Promise<ConformanceReport> {
  const deliveries: WebhookDelivery[] = [];
  const receiver = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
    deliveries.push({ headers: req.headers, rawBody: Buffer.concat(chunks).toString("utf8") });
    res.writeHead(204).end();
  });
  await new Promise<void>((resolve, reject) => {
    receiver.once("error", reject);
    receiver.listen(0, "127.0.0.1", resolve);
  });
  const secret = randomUUID();
  const { port } = receiver.address() as AddressInfo;
  const partner = createPartnerServer({ webhook: { url: `http://127.0.0.1:${port}/webhooks`, secret } });
  try {
    const baseUrl = await partner.listen();
    return await runConformanceSuite({ ...options, baseUrl, webhooks: { secret, deliveries: () => deliveries } });
  } finally {
    await partner.close();
    await new Promise((resolve) => {
      receiver.close(resolve);
      receiver.closeAllConnections();
    });
  }
}
