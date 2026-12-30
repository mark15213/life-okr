// Hustle Reminders bridge: one short run per launchd tick.
//
// Apple gives no server access to Reminders, so this posts what this Mac's Reminders holds to
// Hustle and applies the changes the reply asks for. All merging happens on the server
// (lib/tasks/reconcile.ts); this file only translates between EventKit and JSON.
import AppKit
import EventKit
import Foundation

struct Config: Decodable { var url: URL; var secret: String }

/// Survives between runs. `links` (reminder id → Hustle task id) is written right after each
/// create, so a reply lost afterwards cannot produce the same reminder twice.
struct State: Codable { var links: [String: String] = [:]; var lastSuccess: Date? }

struct WireReminder: Encodable {
    var id: String, taskId: String?, title: String, list: String, priority: Int
    var due: String?, done: Bool, completedAt: String?, recurring: Bool
}
struct Snapshot: Encodable { var lists: [String]; var reminders: [WireReminder] }

struct Fields: Decodable {
    var title: String?, list: String?, priority: Int?, done: Bool?
    /// "" clears the date; absent leaves it alone.
    var due: String?
}
struct Command: Decodable {
    var op: String, taskId: String?, reminderId: String?, notes: String?
    var fields: Fields
}
struct Reply: Decodable { var commands: [Command]; var changed: Int; var warnings: [String] }

struct Failure: Error, CustomStringConvertible {
    var description: String
    init(_ description: String) { self.description = description }
}

let namedLists = ["work", "study", "hustle", "life"]
let home = FileManager.default.homeDirectoryForCurrentUser
let folder = home.appendingPathComponent("Library/Application Support/HustleReminders")
let stateURL = folder.appendingPathComponent("state.json")
let store = EKEventStore()

func log(_ message: String) {
    print("\(ISO8601DateFormatter().string(from: Date())) \(message)")
}

// MARK: Dates

var gregorian: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    return calendar
}()

let utc = ISO8601DateFormatter()

func dueString(_ parts: DateComponents?) -> String? {
    guard let parts, let y = parts.year, let m = parts.month, let d = parts.day else { return nil }
    if parts.hour == nil { return String(format: "%04d-%02d-%02d", y, m, d) }
    var calendar = gregorian
    if let zone = parts.timeZone { calendar.timeZone = zone }
    let clean = DateComponents(year: y, month: m, day: d, hour: parts.hour, minute: parts.minute ?? 0)
    return calendar.date(from: clean).map { utc.string(from: $0) }
}

func setDue(_ due: String, on reminder: EKReminder) throws {
    reminder.alarms?.filter { $0.absoluteDate != nil }.forEach(reminder.removeAlarm)
    if due.isEmpty {
        reminder.dueDateComponents = nil
        return
    }
    let day = due.split(separator: "-").compactMap { Int($0) }
    if due.count == 10, day.count == 3 {
        reminder.dueDateComponents = DateComponents(year: day[0], month: day[1], day: day[2])
        return
    }
    guard let date = utc.date(from: due) else { throw Failure("unreadable due date \(due)") }
    var parts = gregorian.dateComponents([.year, .month, .day, .hour, .minute], from: date)
    parts.timeZone = gregorian.timeZone
    reminder.dueDateComponents = parts
    if date > Date() { reminder.addAlarm(EKAlarm(absoluteDate: date)) }
}

// MARK: Lists

/// Work / Study / Hustle / Life by name, created when missing, plus the default list as inbox.
/// Every other list on the account is private to Reminders and is never read.
func resolveLists() throws -> [String: EKCalendar] {
    guard let fallback = store.defaultCalendarForNewReminders() else {
        throw Failure("Reminders has no default list; is iCloud Reminders turned on for this Mac?")
    }
    let writable = store.calendars(for: .reminder).filter(\.allowsContentModifications)
    var lists: [String: EKCalendar] = [:]
    for key in namedLists {
        let matches = writable.filter { $0.title.trimmingCharacters(in: .whitespaces).lowercased() == key }
        if let match = matches.first(where: { $0.source.sourceIdentifier == fallback.source.sourceIdentifier }) ?? matches.first {
            lists[key] = match
        } else {
            let created = EKCalendar(for: .reminder, eventStore: store)
            created.title = key.capitalized
            created.source = fallback.source
            try store.saveCalendar(created, commit: true)
            log("created the list \(created.title)")
            lists[key] = created
        }
    }
    if !lists.values.contains(where: { $0.calendarIdentifier == fallback.calendarIdentifier }) {
        lists["inbox"] = fallback
    }
    return lists
}

// MARK: One round

func fetch(_ lists: [String: EKCalendar]) async throws -> [EKReminder] {
    let predicate = store.predicateForReminders(in: Array(lists.values))
    // nil means the store could not answer. Treating that as "no reminders" would read as a
    // mass deletion.
    let found: [EKReminder]? = await withCheckedContinuation { done in
        store.fetchReminders(matching: predicate) { done.resume(returning: $0) }
    }
    guard let found else { throw Failure("Reminders did not answer") }
    return found
}

func post(_ snapshot: Snapshot, to config: Config) async throws -> Reply {
    var request = URLRequest(url: config.url.appendingPathComponent("api/reminders/sync"), timeoutInterval: 30)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer \(config.secret)", forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONEncoder().encode(snapshot)
    let (data, response) = try await URLSession.shared.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard status == 200 else {
        throw Failure("server answered \(status): \(String(decoding: data.prefix(200), as: UTF8.self))")
    }
    return try JSONDecoder().decode(Reply.self, from: data)
}

func apply(_ fields: Fields, to reminder: EKReminder, lists: [String: EKCalendar]) throws {
    if let title = fields.title { reminder.title = title }
    if let priority = fields.priority { reminder.priority = priority }
    if let due = fields.due { try setDue(due, on: reminder) }
    if let key = fields.list {
        guard let list = lists[key] else { throw Failure("no list for \(key)") }
        reminder.calendar = list
    }
    if let done = fields.done { reminder.isCompleted = done }
}

func save(_ state: State) throws {
    try JSONEncoder().encode(state).write(to: stateURL, options: .atomic)
}

func run() async throws {
    let config = try JSONDecoder().decode(Config.self, from: Data(contentsOf: folder.appendingPathComponent("config.json")))
    guard config.url.scheme == "https" || config.url.host == "localhost" else {
        throw Failure("the server address must be https")
    }
    guard try await store.requestFullAccessToReminders() else {
        throw Failure("no access: allow Hustle Reminders in System Settings > Privacy & Security > Reminders")
    }
    store.refreshSourcesIfNecessary()

    var state = State()
    if FileManager.default.fileExists(atPath: stateURL.path) {
        state = try JSONDecoder().decode(State.self, from: Data(contentsOf: stateURL))
    }
    let lists = try resolveLists()
    let keyByList = Dictionary(lists.map { ($1.calendarIdentifier, $0) }, uniquingKeysWith: { a, _ in a })

    // Reach back past the last good run: a linked reminder finished while this Mac was off has
    // to be reported as finished, or the server would take its absence for a deletion.
    let twoWeeksAgo = Date().addingTimeInterval(-14 * 86_400)
    let window = min(twoWeeksAgo, (state.lastSuccess ?? twoWeeksAgo).addingTimeInterval(-86_400))

    // Applying changes and then reporting again is how the server learns they took effect.
    for _ in 0..<3 {
        let reminders = try await fetch(lists).filter { r in
            !r.isCompleted || (r.completionDate.map { $0 >= window } ?? false)
        }
        let wire = reminders.compactMap { r -> WireReminder? in
            guard let list = r.calendar.flatMap({ keyByList[$0.calendarIdentifier] }) else { return nil }
            return WireReminder(
                id: r.calendarItemIdentifier, taskId: state.links[r.calendarItemIdentifier],
                title: r.title ?? "", list: list, priority: r.priority, due: dueString(r.dueDateComponents),
                done: r.isCompleted, completedAt: r.completionDate.map { utc.string(from: $0) },
                recurring: r.hasRecurrenceRules)
        }
        let reply = try await post(Snapshot(lists: lists.keys.sorted(), reminders: wire), to: config)
        reply.warnings.forEach { log("warning: \($0)") }
        if reply.changed > 0 || !reply.commands.isEmpty {
            log("\(reply.changed) changed in Hustle, \(reply.commands.count) to change in Reminders")
        }

        // The server has read this snapshot, so links outside it have served their purpose.
        let present = Set(wire.map(\.id))
        state.links = state.links.filter { present.contains($0.key) }
        state.lastSuccess = Date()
        try save(state)
        if reply.commands.isEmpty { return }

        let byId = Dictionary(reminders.map { ($0.calendarItemIdentifier, $0) }, uniquingKeysWith: { a, _ in a })
        for command in reply.commands {
            do {
                if command.op == "create", let taskId = command.taskId {
                    let reminder = EKReminder(eventStore: store)
                    guard let list = command.fields.list.flatMap({ lists[$0] }) else { throw Failure("no list") }
                    reminder.calendar = list
                    if let notes = command.notes, !notes.isEmpty { reminder.notes = notes }
                    try apply(command.fields, to: reminder, lists: lists)
                    try store.save(reminder, commit: true)
                    state.links[reminder.calendarItemIdentifier] = taskId
                    try save(state)
                } else if command.op == "update", let reminder = command.reminderId.flatMap({ byId[$0] }) {
                    try apply(command.fields, to: reminder, lists: lists)
                    try store.save(reminder, commit: true)
                }
            } catch {
                // The next run is told again; one bad item must not hold up the others.
                log("could not \(command.op) a reminder: \(error)")
            }
        }
    }
}

// Lets the system show its permission prompt in front, without a Dock icon.
NSApplication.shared.setActivationPolicy(.accessory)
Task {
    do {
        try await run()
        exit(0)
    } catch {
        log("failed: \(error)")
        exit(1)
    }
}
NSApplication.shared.run()
