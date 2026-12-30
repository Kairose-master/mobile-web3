import SwiftUI

@main
struct WalletApp: App {
    @StateObject private var model = WalletModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .tint(.brand)
                .preferredColorScheme(.light)
                .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                .onOpenURL(perform: model.handle)
                .onChange(of: scenePhase, initial: true) { _, phase in
                    if phase == .active { Task { await model.register() } }
                }
        }
    }
}
