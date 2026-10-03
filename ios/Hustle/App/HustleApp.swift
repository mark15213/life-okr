import SwiftUI

@main
struct HustleApp: App {
    @StateObject private var session = SessionStore()
    @StateObject private var dashboard = DashboardStore()
    @StateObject private var focus = FocusStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(session)
                .environmentObject(dashboard)
                .environmentObject(focus)
                .task {
                    await session.refresh()
                    if session.isAuthed {
                        await dashboard.refresh()
                        await focus.loadTasks()
                        await focus.pullSession()
                        await focus.flushUploads()
                    }
                }
                .onChange(of: scenePhase) { _, phase in
                    guard phase == .active else { return }
                    Task {
                        await session.refresh()
                        guard session.isAuthed else { return }
                        await dashboard.refresh()
                        // pullOrder first: a reorder made on the dashboard while the phone was
                        // in a pocket should be the queue you come back to.
                        await focus.pullOrder()
                        await focus.pullSession()
                        await focus.flushUploads()
                    }
                }
                .onChange(of: focus.dashboardResyncedAt) { _, stamp in
                    // A finished pomodoro has reached TickTick and the dashboard's totals
                    // have been rebuilt, so today's focus number is now worth re-reading.
                    guard stamp != nil else { return }
                    Task { await dashboard.refresh() }
                }
                .onChange(of: session.isAuthed) { _, authed in
                    guard authed else { return }
                    Task { await dashboard.refresh(); await focus.loadTasks(); await focus.pullSession() }
                }
        }
    }
}

enum Tab: Hashable { case today, focus, stats }

struct RootView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var focus: FocusStore
    @State private var tab: Tab = .today
    @State private var showQuickLog = false
    @State private var showLockMode = false

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            if session.checking {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if !session.isAuthed {
                VStack(spacing: 16) {
                    Text("Hustle").font(.system(size: 36, weight: .bold, design: .serif))
                    Text("Unlock to view your dashboard.").foregroundStyle(Theme.muted)
                    Button("Unlock") { session.showUnlock = true }
                        .buttonStyle(.borderedProminent)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.ground)
            } else {
                TabView(selection: $tab) {
                    TodayView(showLockMode: $showLockMode).tag(Tab.today)
                        .tabItem { Label("Today", systemImage: "house") }
                    FocusView(showLockMode: $showLockMode).tag(Tab.focus)
                        .tabItem { Label("Focus", systemImage: "timer") }
                    StatsView().tag(Tab.stats)
                        .tabItem { Label("Stats", systemImage: "chart.bar") }
                }
                .tint(Theme.ink)

                if tab == .today {
                    Button { showQuickLog = true } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 22, weight: .medium))
                            .foregroundStyle(.white)
                            .frame(width: 56, height: 56)
                            .background(Theme.ink, in: Circle())
                            .shadow(color: Theme.ink.opacity(0.35), radius: 16, y: 10)
                    }
                    .accessibilityLabel("Quick log")
                    .padding(.trailing, 20)
                    .padding(.bottom, 70)
                }
            }
        }
        .sheet(isPresented: $showQuickLog) { QuickLogSheet(showLockMode: $showLockMode, switchToFocus: { tab = .focus }) }
        .sheet(isPresented: $session.showUnlock) { UnlockSheet() }
        .fullScreenCover(isPresented: $showLockMode) { LockModeView() }
        .onChange(of: focus.justCompleted) { _, round in
            // Auto-leave Lock mode a minute after a pomodoro finishes.
            guard round != nil, showLockMode else { return }
            Task { try? await Task.sleep(for: .seconds(60)); if focus.engine.current == nil { showLockMode = false } }
        }
    }
}
