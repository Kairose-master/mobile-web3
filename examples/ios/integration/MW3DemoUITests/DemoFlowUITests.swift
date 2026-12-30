import XCTest

/// Drives the two installed demo apps by tapping their real buttons.
/// Balances are read independently from the demo server, never supplied to the apps.
final class DemoFlowUITests: XCTestCase {
    private let partner = XCUIApplication(bundleIdentifier: "com.kairose.mobileweb3.demo.partner")
    private let wallet = XCUIApplication(bundleIdentifier: "com.kairose.mobileweb3.demo.wallet")
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    private let env = ProcessInfo.processInfo.environment
    private lazy var pause = TimeInterval(env["MW3_PAUSE"] ?? "") ?? 2.5
    private lazy var server = env["MW3_SERVER"] ?? "http://127.0.0.1:8788"
    private let started = Date()

    private struct DemoState: Decodable {
        let points: String
        let owner: String?
        let ownerOkrwFormatted: String
    }

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    override func tearDownWithError() throws {
        if let run = testRun, !run.hasSucceeded { capture("failure") }
    }

    func testOwnerApprovalFlow() throws {
        // Wallet first: it creates its key and registers its address.
        step("launch-wallet")
        wallet.launch()
        XCTAssertTrue(element("b.return", in: wallet).waitForExistence(timeout: 120), "Wallet home did not appear")
        try waitForRegisteredOwner()
        hold()

        step("launch-partner")
        let meshkit = env["MW3_MESHKIT"] == "1"
        if meshkit {
            for name in ["MW3_MESHKIT", "MW3_MESHKIT_URL", "MW3_MESHKIT_RECEIPT_KEY", "MW3_MESHKIT_CALLER_SEED"] {
                partner.launchEnvironment[name] = try XCTUnwrap(env[name], "Missing \(name)")
            }
        }
        partner.launch()
        waitForStatus("Ready")
        XCTAssertEqual(element("a.meshkit", in: partner).exists, meshkit)
        try setUpOwnerIfAsked()
        let initial = try readState()
        let initialPoints = try points(initial)
        capture("01-ready")

        // Conversion 1: the owner rejects.
        requestAndSend(label: "first")
        capture("02-wallet-reject")
        tap("b.reject", in: wallet)
        waitForForeground(partner)
        waitForStatus("Rejected by owner")
        let rejected = try readState()
        XCTAssertEqual(rejected.points, initial.points, "Rejection changed the points balance")
        XCTAssertEqual(rejected.ownerOkrwFormatted, initial.ownerOkrwFormatted, "Rejection changed the OKRW balance")
        capture("03-rejected")
        hold()

        // Conversion 2: the owner approves, and the partner app submits the signature.
        requestAndSend(label: "second")
        capture("04-wallet-approve")
        tap("b.approve", in: wallet)
        waitForForeground(partner)
        waitForStatus("Settled on-chain")
        let settled = try readState()
        XCTAssertEqual(try points(settled), initialPoints - 20_000, "Settlement did not deduct 20,000 points")
        XCTAssertEqual(try okrw(settled), try okrw(initial) + 1_000, "Settlement did not pay 1,000 OKRW")
        logText("a.txHash")
        capture("05-settled")
        hold()

        // Replay: the contract must refuse the used approval.
        tap("a.replay", in: partner)
        waitForStatus("Replay refused")
        let replayed = try readState()
        XCTAssertEqual(replayed.points, settled.points, "Replay changed the points balance")
        XCTAssertEqual(replayed.ownerOkrwFormatted, settled.ownerOkrwFormatted, "Replay changed the OKRW balance")
        XCTAssertTrue(element("a.refusal", in: partner).label.contains("NonceAlreadyUsed"))
        logText("a.refusal")
        capture("06-replay-refused")
        hold()
        hold()
        step("done")
    }

    // MARK: - Flow helpers

    private func requestAndSend(label: String) {
        step("\(label)-conversion")
        tap("a.request", in: partner)
        waitForStatus("Quote received")
        tap("a.send", in: partner)
        waitForForeground(wallet)
        XCTAssertTrue(element("b.approve", in: wallet).waitForExistence(timeout: 60), "Wallet did not show the quote")
        XCTAssertTrue(element("b.reject", in: wallet).exists, "Wallet did not offer Reject")
    }

    private func setUpOwnerIfAsked() throws {
        guard element("a.setup", in: partner).exists, !element("a.request", in: partner).isEnabledIfPresent else { return }
        tap("a.setup", in: partner)
        waitForForeground(wallet)
        try waitForRegisteredOwner()
        tap("b.return", in: wallet)
        waitForForeground(partner)
    }

    private func element(_ id: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func tap(_ id: String, in app: XCUIApplication) {
        let target = element(id, in: app)
        XCTAssertTrue(target.waitForExistence(timeout: 60), "\(id) did not appear")
        hold()
        let deadline = Date().addingTimeInterval(10)
        while !(target.isEnabled && target.isHittable) && Date() < deadline {
            if target.isEnabled { app.swipeUp() }
            sleepFor(0.4)
        }
        XCTAssertTrue(target.isEnabled && target.isHittable, "\(id) is not tappable")
        step("tap-\(id)")
        target.tap()
    }

    private func waitForStatus(_ expected: String, timeout: TimeInterval = 120) {
        let status = element("a.status", in: partner)
        let deadline = Date().addingTimeInterval(timeout)
        var seen = "<missing>"
        while Date() < deadline {
            if status.exists {
                seen = status.label
                if seen == expected || (status.value as? String) == expected { return }
                if seen == "Error" { break }
            }
            sleepFor(0.25)
        }
        let detail = element("a.error", in: partner)
        XCTFail("Expected status '\(expected)', found '\(seen)'. \(detail.exists ? detail.label : "")")
    }

    /// Waits for a real URL-scheme switch, accepting the iOS confirmation if shown.
    private func waitForForeground(_ app: XCUIApplication, timeout: TimeInterval = 120) {
        let open = springboard.alerts.buttons.matching(NSPredicate(format: "label IN %@", ["Open", "열기"])).firstMatch
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if open.exists {
                sleepFor(1)
                step("tap-system-open")
                open.tap()
            } else if app.state == .runningForeground {
                return
            }
            sleepFor(0.25)
        }
        XCTFail("The other app did not come to the foreground")
    }

    // MARK: - Independent balance checks

    private func waitForRegisteredOwner() throws {
        let deadline = Date().addingTimeInterval(60)
        while Date() < deadline {
            if try readState().owner != nil { return }
            sleepFor(0.5)
        }
        XCTFail("Wallet did not register an owner address")
    }

    private func readState() throws -> DemoState {
        let url = try XCTUnwrap(URL(string: server + "/demo/state"))
        var result: Result<Data, Error>?
        let finished = expectation(description: "GET /demo/state")
        URLSession.shared.dataTask(with: url) { data, response, error in
            if let data, (response as? HTTPURLResponse)?.statusCode == 200 {
                result = .success(data)
            } else {
                result = .failure(error ?? URLError(.badServerResponse))
            }
            finished.fulfill()
        }.resume()
        wait(for: [finished], timeout: 15)
        return try JSONDecoder().decode(DemoState.self, from: XCTUnwrap(result).get())
    }

    private func points(_ state: DemoState) throws -> Int {
        try XCTUnwrap(Int(state.points), "Unreadable points: \(state.points)")
    }

    private func okrw(_ state: DemoState) throws -> Decimal {
        try XCTUnwrap(Decimal(string: state.ownerOkrwFormatted.replacingOccurrences(of: ",", with: "")))
    }

    // MARK: - Pacing and evidence

    private func hold() { sleepFor(pause) }

    private func sleepFor(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }

    /// Epoch timestamps let record.sh locate the flow inside the video.
    private func step(_ name: String) {
        let now = Date()
        print(String(format: "MW3_STEP %.2f +%.1fs %@", now.timeIntervalSince1970, now.timeIntervalSince(started), name))
    }

    /// Copies text the app is really displaying into the test log.
    private func logText(_ id: String) {
        let text = element(id, in: partner)
        print("MW3_SHOWN \(id) \(text.exists ? text.label : "<not shown>")")
    }

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

private extension XCUIElement {
    var isEnabledIfPresent: Bool { exists && isEnabled }
}
