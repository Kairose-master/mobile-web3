import SwiftUI
import UIKit

private let accent = Color(red: 0.05, green: 0.36, blue: 0.91)
private let ink = Color(red: 0.06, green: 0.10, blue: 0.20)
private let muted = Color(red: 0.34, green: 0.39, blue: 0.48)

@main
struct PartnerApp: App {
    private static var transport: DemoTransport {
        #if MW3_MESHKIT
        let env = ProcessInfo.processInfo.environment
        if env["MW3_MESHKIT"] == "1" { return MeshDemoTransport(environment: env) }
        #endif
        return HTTPTransport()
    }

    @StateObject private var model = PartnerModel(
        transport: Self.transport, store: .standard,
        open: { url in await UIApplication.shared.open(url) })
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            PartnerView(model: model)
                .preferredColorScheme(.light)
                .tint(accent)
                .onOpenURL { url in Task { await model.handle(url: url) } }
                .onChange(of: phase, initial: true) { _, new in
                    if new == .active { Task { await model.refresh() } }
                }
        }
    }
}

struct PartnerView: View {
    @ObservedObject var model: PartnerModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                statusCard
                HStack(spacing: 12) {
                    balance("Partner points", model.points, id: "a.points")
                    balance("Owner OKRW", model.okrw, id: "a.okrw")
                }
                details
            }
            .padding(20)
        }
        .background(Color(red: 0.95, green: 0.97, blue: 1.0).ignoresSafeArea())
        .safeAreaInset(edge: .bottom) { actions }
    }

    private var header: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("MW3 Partner").font(.system(size: 32, weight: .bold)).foregroundStyle(ink)
                Text(model.chainId.map { "Local Anvil · chain \(String($0)) · no real funds" }
                     ?? "Local Anvil · no real funds")
                    .font(.system(size: 15)).foregroundStyle(muted)
                if model.meshKitEnabled {
                    Text("MeshKit · signed calls").font(.footnote.weight(.semibold)).foregroundStyle(accent)
                        .accessibilityIdentifier("a.meshkit")
                }
            }
            Spacer()
            Button { Task { await model.refresh() } } label: {
                Image(systemName: "arrow.clockwise").font(.system(size: 20, weight: .semibold))
                    .frame(width: 44, height: 44)
            }
            .disabled(model.busy)
            .accessibilityLabel("Refresh")
            .accessibilityIdentifier("a.refresh")
        }
    }

    private var statusColor: Color {
        switch model.status {
        case .ready, .quoted: return accent
        case .settled, .refused: return Color(red: 0.03, green: 0.48, blue: 0.28)
        case .rejected: return Color(red: 0.70, green: 0.34, blue: 0.0)
        case .error: return Color(red: 0.78, green: 0.12, blue: 0.14)
        }
    }

    private var statusIcon: String {
        switch model.status {
        case .ready: return "circle.fill"
        case .quoted: return "doc.text.fill"
        case .settled: return "checkmark.circle.fill"
        case .rejected: return "hand.raised.fill"
        case .refused: return "lock.shield.fill"
        case .error: return "exclamationmark.triangle.fill"
        }
    }

    private var statusCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Image(systemName: statusIcon).accessibilityHidden(true)
                Text(model.status.rawValue).accessibilityIdentifier("a.status")
            }
            .font(.system(size: 24, weight: .bold))
            if let activity = model.activity {
                HStack(spacing: 8) {
                    ProgressView().tint(.white)
                    Text(activity).accessibilityIdentifier("a.activity")
                }
                .font(.system(size: 17, weight: .medium))
            }
        }
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(statusColor, in: RoundedRectangle(cornerRadius: 16))
    }

    private func balance(_ title: String, _ value: String?, id: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 15, weight: .medium)).foregroundStyle(muted)
            Text(value ?? "—").font(.system(size: 30, weight: .bold)).monospacedDigit()
                .foregroundStyle(ink).lineLimit(1).minimumScaleFactor(0.6)
                .accessibilityIdentifier(id)
        }
        .card()
    }

    @ViewBuilder private var details: some View {
        if let error = model.errorDetail {
            Text(error).font(.system(size: 17)).foregroundStyle(ink)
                .accessibilityIdentifier("a.error").card()
        }
        if let refusal = model.refusal {
            VStack(alignment: .leading, spacing: 8) {
                caption("Contract refused the replay")
                Text(refusal.error).font(.system(size: 20, weight: .bold, design: .monospaced))
                    .foregroundStyle(ink).accessibilityIdentifier("a.refusal")
                unchanged
            }.card()
        }
        if let s = model.settlement {
            VStack(alignment: .leading, spacing: 8) {
                caption("Transaction · block \(s.blockNumber)")
                Text(s.txHash).font(.system(size: 16, weight: .medium, design: .monospaced))
                    .foregroundStyle(ink).textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("a.txHash")
            }.card()
        } else if let q = model.quote {
            VStack(alignment: .leading, spacing: 10) {
                caption("Quote from \(q.partnerName)")
                Text("\(q.amountInFormatted) points → \(q.amountOutFormatted) OKRW")
                    .font(.system(size: 22, weight: .bold)).foregroundStyle(ink)
                    .lineLimit(1).minimumScaleFactor(0.7)
                    .accessibilityIdentifier("a.quote")
                row("Rate", q.rate)
                row("Recipient", short(q.recipient))
                row("Expires", Date(timeIntervalSince1970: TimeInterval(q.deadline))
                    .formatted(date: .abbreviated, time: .shortened))
                if model.status == .rejected { unchanged }
            }.card()
        } else if model.stateLoaded {
            VStack(alignment: .leading, spacing: 10) {
                caption(model.owner == nil ? "Owner wallet not registered" : "Owner wallet")
                Text(model.owner.map(short) ?? "Set up MW3 Wallet to continue.")
                    .font(.system(size: 20, weight: .semibold)).foregroundStyle(ink)
            }.card()
        }
    }

    @ViewBuilder private var unchanged: some View {
        if model.balancesUnchanged {
            Label("Balances unchanged", systemImage: "equal.circle.fill")
                .font(.system(size: 17, weight: .semibold)).foregroundStyle(ink)
                .accessibilityIdentifier("a.unchanged")
        }
    }

    private var actions: some View {
        VStack(spacing: 10) {
            if model.stateLoaded && model.owner == nil {
                action("Set up owner wallet", "a.setup", primary: true) { await model.setUpWallet() }
            } else {
                if model.retryDecision != nil {
                    action("Retry", "a.retry", primary: true) { await model.retry() }
                }
                if model.awaitingOwner {
                    action("Send to owner wallet", "a.send", primary: true) { await model.sendToWallet() }
                }
                if model.settlement != nil {
                    action("Try replay", "a.replay", primary: model.refusal == nil) { await model.replay() }
                }
                action("AI agent: request conversion", "a.request", primary: requestIsPrimary) {
                    await model.requestConversion()
                }
                .disabled(model.owner == nil)
                Text("Scripted agent request - local demo")
                    .font(.system(size: 14)).foregroundStyle(muted)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 12)
        .frame(maxWidth: .infinity)
        .background(.white)
    }

    private var requestIsPrimary: Bool {
        !model.awaitingOwner && model.retryDecision == nil
            && (model.settlement == nil || model.refusal != nil)
    }

    private func action(_ title: String, _ id: String, primary: Bool,
                        run: @escaping () async -> Void) -> some View {
        Button { Task { await run() } } label: { Text(title) }
            .buttonStyle(ActionStyle(primary: primary))
            .disabled(model.busy)
            .accessibilityIdentifier(id)
    }

    private func caption(_ text: String) -> some View {
        Text(text).font(.system(size: 15, weight: .medium)).foregroundStyle(muted)
    }

    private func row(_ title: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).foregroundStyle(muted)
            Spacer()
            Text(value).fontWeight(.medium).foregroundStyle(ink).multilineTextAlignment(.trailing)
        }.font(.system(size: 17))
    }

    private func short(_ address: String) -> String { "\(address.prefix(8))…\(address.suffix(6))" }
}

private struct ActionStyle: ButtonStyle {
    let primary: Bool
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 19, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 54)
            .foregroundStyle(primary ? Color.white : accent)
            .background(primary ? accent : accent.opacity(0.1), in: RoundedRectangle(cornerRadius: 14))
            .contentShape(Rectangle())
            .opacity(enabled ? (configuration.isPressed ? 0.7 : 1) : 0.4)
    }
}

private extension View {
    func card() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(.white, in: RoundedRectangle(cornerRadius: 16))
    }
}
