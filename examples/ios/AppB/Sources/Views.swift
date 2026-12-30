import SwiftUI

private func chainName(_ id: Int) -> String {
    switch id {
    case 4_100_101: return "Maroo Testnet"
    case 31_337: return "Local Anvil"
    default: return "chain \(id)"
    }
}

extension Color {
    static let brand = Color(red: 0.02, green: 0.47, blue: 0.30)
    static let brandSoft = Color(red: 0.90, green: 0.96, blue: 0.93)
    static let page = Color(red: 0.965, green: 0.975, blue: 0.97)
}

struct RootView: View {
    @EnvironmentObject private var model: WalletModel

    var body: some View {
        VStack(spacing: 0) {
            Text("DEMO KEY - local testing only")
                .font(.subheadline.bold())
                .frame(maxWidth: .infinity)
                .padding(.vertical, 9)
                .background(Color(red: 1, green: 0.86, blue: 0.45))
                .accessibilityIdentifier("b.demoKey")
            if let request = model.request {
                ApprovalView(request: request)
            } else {
                HomeView()
            }
        }
        .foregroundStyle(.black)
        .background(Color.page)
    }
}

struct StatusHeader: View {
    @EnvironmentObject private var model: WalletModel

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Label("MW3 Wallet", systemImage: "checkmark.shield.fill")
                .font(.headline)
                .foregroundStyle(Color.brand)
            Text(model.status.rawValue)
                .font(.largeTitle.bold())
                .foregroundStyle(model.status == .error ? Color.red : .black)
                .accessibilityIdentifier("b.status")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct HomeView: View {
    @EnvironmentObject private var model: WalletModel
    @State private var showLicenses = false

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            StatusHeader()
            if let detail = model.detail {
                Text(detail).font(.title3).accessibilityIdentifier("b.detail")
            }
            if let address = model.address {
                Card {
                    Text("Owner address").font(.headline).foregroundStyle(.secondary)
                    Text(address).font(.title3.monospaced()).accessibilityIdentifier("b.address")
                    Divider()
                    registration
                }
                Text("The private key was generated in this app and never leaves it.")
                    .font(.body)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            Button("Return to Partner", action: model.returnToPartner)
                .buttonStyle(BigButton(filled: true))
                .accessibilityIdentifier("b.return")
            Button("Open-source licenses") { showLicenses = true }
                .font(.footnote)
                .frame(maxWidth: .infinity)
        }
        .padding(20)
        .sheet(isPresented: $showLicenses) { LicensesView() }
    }

    @ViewBuilder private var registration: some View {
        switch model.registration {
        case .working:
            Label("Registering with local demo server", systemImage: "clock")
        case .done:
            Label("Registered with local demo server", systemImage: "checkmark.circle.fill").foregroundStyle(Color.brand)
        case .failed:
            HStack {
                Label("Local demo server not reachable", systemImage: "exclamationmark.triangle.fill")
                Spacer()
                Button("Retry") { Task { await model.register() } }.bold()
            }
        }
    }
}

/// Every value here except the partner's name comes from the EIP-712 message or domain being signed.
struct ApprovalView: View {
    @EnvironmentObject private var model: WalletModel
    let request: WalletModel.Request

    var body: some View {
        let message = request.approval.message
        let domain = request.approval.domain
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let secondsLeft = max(0, Int(message.expiry.timeIntervalSince(context.date).rounded(.down)))
            VStack(spacing: 0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        StatusHeader()
                        Card {
                            AmountRow(title: "You give", value: message.pointsText, unit: "points", id: "b.amountIn")
                            Divider()
                            AmountRow(title: "You receive", value: message.okrwText, unit: "OKRW", id: "b.amountOut")
                        }
                        Card {
                            Field("Requested by (name not signed)", request.partnerName, id: "b.partner")
                            Field("Recipient - this wallet", message.recipient, mono: true, id: "b.recipient")
                            Field("Expires", secondsLeft > 0
                                ? "\(message.expiry.formatted(date: .omitted, time: .standard)) (\(secondsLeft / 60)m \(secondsLeft % 60)s left)"
                                : "Expired", id: "b.deadline")
                            Field("Nonce", message.nonce, mono: true, id: "b.nonce")
                            Field("Contract on \(chainName(domain.chainId))", domain.verifyingContract,
                                  mono: true, id: "b.contract")
                        }
                        Card {
                            Field("Agent", message.agent, mono: true, id: "b.agent")
                            Field("Conversion ID", message.conversionId, mono: true, id: "b.conversionId")
                            Field("Quote hash", message.quoteHash, mono: true, id: "b.quoteHash")
                            Field("Partner ID hash", message.partnerIdHash, mono: true, id: "b.partnerIdHash")
                            Field("Agent ID hash", message.agentIdHash, mono: true, id: "b.agentIdHash")
                            Field("EIP-712 digest, computed on this device", request.digest, mono: true, id: "b.digest")
                        }
                    }
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                }
                HStack(spacing: 12) {
                    Button("Reject", action: model.reject)
                        .buttonStyle(BigButton(filled: false))
                        .frame(width: 120)
                        .accessibilityIdentifier("b.reject")
                    Button("Approve and sign", action: model.approve)
                        .buttonStyle(BigButton(filled: true))
                        .disabled(secondsLeft == 0)
                        .accessibilityIdentifier("b.approve")
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .background(.white)
            }
        }
    }
}

struct AmountRow: View {
    let title: String, value: String, unit: String, id: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.headline).foregroundStyle(.secondary)
            Text("\(value) \(unit)")
                .font(.system(size: 36, weight: .bold, design: .rounded))
                .foregroundStyle(Color.brand)
                .minimumScaleFactor(0.4)
                .accessibilityIdentifier(id)
        }
    }
}

struct Field: View {
    let title: String, value: String, mono: Bool, id: String

    init(_ title: String, _ value: String, mono: Bool = false, id: String) {
        (self.title, self.value, self.mono, self.id) = (title, value, mono, id)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
            Text(value)
                .font(mono ? .callout.monospaced() : .title3.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier(id)
        }
    }
}

struct Card<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 9) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(.white, in: RoundedRectangle(cornerRadius: 18))
    }
}

struct BigButton: ButtonStyle {
    let filled: Bool
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.title3.bold())
            .frame(maxWidth: .infinity, minHeight: 58)
            .foregroundStyle(filled ? .white : Color.brand)
            .background(filled ? Color.brand : .brandSoft, in: RoundedRectangle(cornerRadius: 16))
            .opacity(!isEnabled ? 0.4 : configuration.isPressed ? 0.7 : 1)
    }
}

struct LicensesView: View {
    @Environment(\.dismiss) private var dismiss
    private let text = Bundle.main.url(forResource: "THIRD_PARTY_LICENSES", withExtension: "txt")
        .flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? "License file missing."

    var body: some View {
        NavigationStack {
            ScrollView { Text(text).font(.footnote).padding() }
                .navigationTitle("Licenses")
                .toolbar { Button("Done") { dismiss() } }
        }
    }
}
