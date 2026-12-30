import SwiftUI
import UIKit

private let accent = Color(red: 0.05, green: 0.36, blue: 0.91)
private let emerald = Color(red: 0.03, green: 0.48, blue: 0.28)
private let crimson = Color(red: 0.78, green: 0.14, blue: 0.16)
private let ink = Color(red: 0.07, green: 0.10, blue: 0.18)
private let muted = Color(red: 0.36, green: 0.41, blue: 0.50)

@main
struct MW3AgentPartnerApp: App {
    @StateObject private var model = AgentModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            AgentChatView(model: model)
                .preferredColorScheme(.light)
                .tint(accent)
                .onOpenURL { url in Task { await model.handle(url: url) } }
                .onChange(of: phase, initial: true) { _, new in
                    if new == .active { Task { await model.refresh() } }
                }
        }
    }
}

struct AgentChatView: View {
    @ObservedObject var model: AgentModel

    var body: some View {
        VStack(spacing: 0) {
            topBanner
            balanceStrip
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if model.entries.isEmpty {
                            emptyHint
                        }
                        ForEach(model.entries) { entry in
                            entryView(entry).id(entry.id)
                        }
                        if let act = model.activity {
                            HStack(spacing: 8) {
                                ProgressView().tint(accent)
                                Text(act).font(.footnote.weight(.medium)).foregroundStyle(muted)
                            }
                            .padding(.vertical, 6)
                            .id("activity")
                        }
                    }
                    .padding(14)
                }
                .onChange(of: model.entries.count) { _, _ in
                    if let last = model.entries.last?.id {
                        withAnimation { proxy.scrollTo(last, anchor: .bottom) }
                    }
                }
            }
            Divider()
            inputBar
        }
        .background(Color(red: 0.96, green: 0.97, blue: 0.99).ignoresSafeArea())
    }

    private var topBanner: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.isKo ? "MW3 Partner · AI 에이전트" : "MW3 Partner · AI Agent")
                        .font(.system(size: 21, weight: .bold))
                        .foregroundStyle(ink)
                    Text(model.isKo
                         ? "\(model.networkLabel) · 테스트넷 전용 · 외부 감사 없음"
                         : "\(model.networkLabel) · Testnet only · Unaudited")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(muted)
                }
                Spacer()
                Text("LLM: \(model.modelName)")
                    .font(.system(size: 11, weight: .semibold, design: .monospaced))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(accent.opacity(0.12))
                    .foregroundStyle(accent)
                    .clipShape(Capsule())
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Color.white)
    }

    private var balanceStrip: some View {
        HStack(spacing: 10) {
            statPill(
                title: model.isKo ? "게임 골드 (PTS)" : "Game Gold (PTS)",
                value: model.points,
                id: "a.points"
            )
            statPill(
                title: model.isKo ? "소유자 tOKRW" : "Owner tOKRW",
                value: model.okrw,
                id: "a.okrw"
            )
            if model.owner == nil {
                Button(model.isKo ? "지갑 연결" : "Link Wallet") {
                    model.openWalletForSetup()
                }
                .font(.caption.bold())
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("a.setup")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color.white)
    }

    private func statPill(title: String, value: String, id: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.system(size: 11)).foregroundStyle(muted)
            Text(value).font(.system(size: 16, weight: .bold, design: .rounded)).foregroundStyle(ink)
                .accessibilityIdentifier(id)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(Color(red: 0.94, green: 0.96, blue: 1.0))
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }

    private var emptyHint: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(model.isKo ? "실제 LLM 도구 호출 데모" : "Real LLM Tool-Calling Demo")
                .font(.subheadline.bold()).foregroundStyle(ink)
            Text(model.isKo
                 ? "자연어로 포인트 전환을 요청해 보세요. 에이전트는 견적 요청만 가능하며, 한도 초과나 직접 서명은 차단됩니다. 실제 정산은 소유자의 MW3 Wallet EIP-712 서명 후에만 진행됩니다."
                 : "Ask in natural language to convert app points. The LLM agent can only request quotes; over-limit requests and direct signing are blocked. Settlement requires the owner's EIP-712 signature in MW3 Wallet.")
                .font(.footnote).foregroundStyle(muted)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    @ViewBuilder
    private func entryView(_ entry: ChatEntry) -> some View {
        switch entry.kind {
        case .user(let text):
            HStack {
                Spacer(minLength: 44)
                Text(text)
                    .font(.system(size: 15))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 13)
                    .padding(.vertical, 10)
                    .background(accent)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
            }

        case .assistant(let text, let modelTag, let tools):
            VStack(alignment: .leading, spacing: 8) {
                ForEach(tools) { tool in
                    toolCard(tool)
                }
                VStack(alignment: .leading, spacing: 5) {
                    Text(modelTag)
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(muted)
                    Text(text)
                        .font(.system(size: 14.5))
                        .foregroundStyle(ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.black.opacity(0.07), lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }

        case .quoteReady(let pending):
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Image(systemName: "doc.text.fill").foregroundStyle(accent)
                    Text(model.isKo ? "EIP-712 견적 생성됨 · 소유자 승인 대기" : "EIP-712 Quote Ready · Owner Approval Required")
                        .font(.footnote.bold()).foregroundStyle(ink)
                }
                Text("\(pending.amountInFormatted) PTS → \(pending.amountOutFormatted) tOKRW (\(pending.rate))")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(ink)
                Button {
                    model.openWalletForPendingApproval()
                } label: {
                    HStack {
                        Image(systemName: "checkmark.shield.fill")
                        Text(model.isKo ? "MW3 Wallet에서 EIP-712 서명하기" : "Approve & Sign in MW3 Wallet")
                    }
                    .font(.subheadline.bold())
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("a.openWallet")
            }
            .padding(12)
            .background(Color(red: 0.92, green: 0.95, blue: 1.0))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(accent.opacity(0.3), lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 14))

        case .settled(let receipt):
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Image(systemName: "checkmark.seal.fill").foregroundStyle(emerald)
                    Text(model.isKo ? "Maroo 테스트넷 정산 완료" : "Settled on Maroo Testnet")
                        .font(.subheadline.bold()).foregroundStyle(emerald)
                }
                Text("Tx: \(shortHash(receipt.txHash)) · Block #\(receipt.blockNumber)")
                    .font(.system(size: 12, weight: .semibold, design: .monospaced))
                    .foregroundStyle(ink)
                if let exp = receipt.explorerUrl {
                    Text(exp)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(muted)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(red: 0.90, green: 0.97, blue: 0.93))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(emerald.opacity(0.35), lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 14))

        case .systemNote(let text, let isError):
            Text(text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(isError ? crimson : muted)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background((isError ? crimson : muted).opacity(0.1))
                .clipShape(RoundedRectangle(cornerRadius: 10))
        }
    }

    private func toolCard(_ tool: ToolCallItem) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Image(systemName: tool.ok ? "wrench.and.screwdriver.fill" : "hand.raised.fill")
                    .font(.caption)
                    .foregroundStyle(tool.ok ? emerald : crimson)
                Text(tool.name)
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                    .foregroundStyle(ink)
                Spacer()
                Text(tool.ok ? "OK" : (tool.errorCode ?? "BLOCKED"))
                    .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background((tool.ok ? emerald : crimson).opacity(0.15))
                    .foregroundStyle(tool.ok ? emerald : crimson)
                    .clipShape(Capsule())
            }
            Text(tool.compactArgs)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(muted)
                .lineLimit(2)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(tool.ok ? Color(red: 0.95, green: 0.98, blue: 0.96) : Color(red: 1.0, green: 0.94, blue: 0.94))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke((tool.ok ? emerald : crimson).opacity(0.28), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }

    private var inputBar: some View {
        HStack(spacing: 8) {
            TextField(
                model.isKo ? "예: 게임 골드 200포인트 OKRW로 바꿔 줘" : "e.g. Convert 200 points of game gold to OKRW",
                text: $model.inputText
            )
            .textFieldStyle(.roundedBorder)
            .disabled(model.busy)
            .accessibilityIdentifier("a.input")
            Button {
                Task { await model.sendCurrentInput() }
            } label: {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 28))
            }
            .disabled(model.busy || model.inputText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("a.send")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(Color.white)
    }

    private func shortHash(_ h: String) -> String {
        guard h.count > 18 else { return h }
        return "\(h.prefix(10))…\(h.suffix(6))"
    }
}
