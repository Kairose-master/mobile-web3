# @mobile-web3/phone-control

A restricted fallback for reading and navigating apps that have no structured interface. It refuses every action that is not on an allowlist, and it is not a way to move value: conversions belong in `@mobile-web3/app2app`.

> **Status: mock driver only.** The demo and tests use `MockPhoneDriver` or injected clients. `MobileMcpDriver` can connect to `@mobilenext/mobile-mcp`, but it has not been tested on a real phone. Do not rely on it for a device you care about.

## Key exports

| Export | Purpose |
| :--- | :--- |
| `PhoneAgentController` | Runs a goal step by step, with safety checks before each action |
| `AllowlistedDeviceDriver`, `STRICT_DENY_ALL_POLICY` | Enforces a default-deny allowlist around any driver |
| `MockPhoneDriver` | Virtual phone for tests and demos |
| `MobileMcpDriver` | Driver for `@mobilenext/mobile-mcp`, untested on hardware |
| `DeterministicLocalPlanner` | Offline planner that needs no model |
| `OpenAICompatibleBackend` | Planner for any OpenAI-compatible chat endpoint |

## Usage

```ts
import { AllowlistedDeviceDriver, DeterministicLocalPlanner, MockPhoneDriver, PhoneAgentController } from "@mobile-web3/phone-control";

const driver = new AllowlistedDeviceDriver(new MockPhoneDriver(), {
  allowedApps: { home: {}, notes: {} },
});
const controller = new PhoneAgentController(driver, new DeterministicLocalPlanner());

const result = await controller.run("open notes");
console.log(result.message); // "Visible text: notes | My Notes"

await controller.run("transfer money").catch((error) => console.log(error.message));
// DENY_SCREEN_CONTROL_VALUE_TRANSFER: ...
```

## Safety behavior

- Apps, elements and actions must be listed. You can also restrict screens. Taps by raw coordinates are off by default.
- `PhoneAgentController` refuses to act when the device is locked or a stop was requested. `MobileMcpDriver` treats an unreadable screen as locked.
- Fields marked sensitive are masked before the screen reaches the planner. This depends on the driver marking them correctly.
- Keyword checks for payments and covert actions are a second layer and can miss wording. The allowlist is the main boundary, so do not list elements that move value.

With `OpenAICompatibleBackend`, the masked screen content is sent to the endpoint you configure.

## License

[Apache-2.0](../../LICENSE)
