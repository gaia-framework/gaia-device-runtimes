#include <ArduinoJson.h>
#include "src/gaia/GaiaEmbeddedDevice.h"
#include "src/gaia/GaiaEmbeddedProtocol.h"
#include "src/gaia/GaiaEventQueue.h"

unsigned int failures = 0;
unsigned int handledCommands = 0;

void expect(bool condition, const char* message) {
  if (condition) return;

  failures++;
  Serial.print("FAIL ");
  Serial.println(message);
}

void handleProbePing(JsonObject command, JsonArray results) {
  handledCommands++;
  StaticJsonDocument<64> payload;
  payload["ok"] = true;
  Gaia::addSuccessResult(results, command["id"] | "", payload.as<JsonObject>());
}

const Gaia::GaiaCommandRegistration registrations[] = {
  { "probe_ping", handleProbePing },
};

class ProbeTransport : public Gaia::GaiaHttpTransport {
public:
  explicit ProbeTransport(uint8_t failureMode) : failureMode(failureMode) {}

  unsigned int sessions = 0;
  unsigned int checkIns = 0;
  unsigned int results = 0;
  size_t eventCounts[4] = { 0, 0, 0, 0 };
  bool valid = true;

  bool postJson(const char* route, const String& body, String& response) override {
    if (strcmp(route, "/connected-devices/embedded/sessions") == 0) {
      sessions++;
      response = "{\"sessionId\":\"probe-session\",\"pollIntervalMs\":1}";
      return true;
    }

    StaticJsonDocument<512> request;
    if (strcmp(route, "/connected-devices/embedded/check-ins") != 0 || deserializeJson(request, body)) {
      valid = false;
      return false;
    }

    if (request["results"].size() > 0) {
      results++;
      valid = valid && request["results"][0]["success"] == true;
      valid = valid && request["results"][0]["commandId"] == "probe-command";
      valid = valid && request["results"][0]["payload"]["ok"] == true;
      response = "{}";
      return true;
    }

    if (checkIns >= 4) {
      valid = false;
      return false;
    }

    eventCounts[checkIns] = request["events"].size();
    if (eventCounts[checkIns] > 0) {
      valid = valid && request["events"][0]["event"] == "probe.event";
      valid = valid && request["events"][0]["payload"]["sequence"] == 7;
    }
    checkIns++;

    if (checkIns == 1 && failureMode == 1) return false;
    if (checkIns == 1 && failureMode == 2) {
      response = "not-json";
      return true;
    }

    if (!commandIssued) {
      commandIssued = true;
      response = "{\"pollIntervalMs\":1,\"commands\":[{\"id\":\"probe-command\",\"action\":\"probe_ping\",\"payload\":{}}]}";
    } else {
      response = "{\"pollIntervalMs\":1,\"commands\":[]}";
    }

    return true;
  }

private:
  uint8_t failureMode;
  bool commandIssued = false;
};

void runQueueScenario() {
  Gaia::GaiaEventQueue queue;
  StaticJsonDocument<64> payload;
  payload["sequence"] = 7;
  expect(queue.push("probe.event", payload.as<JsonObject>()), "queue accepts an event");

  StaticJsonDocument<256> first;
  queue.appendTo(first.to<JsonArray>());
  expect(queue.size() == 1, "serialization retains the event before delivery");

  StaticJsonDocument<256> second;
  queue.appendTo(second.to<JsonArray>());
  expect(second.size() == 1, "a retry serializes the retained event");
  expect(second[0]["payload"]["sequence"] == 7, "a retry preserves the event payload");

  queue.clear();
  expect(queue.size() == 0, "explicit acknowledgement clears the queue");
}

void runRecoveryScenario(uint8_t failureMode) {
  const unsigned int beforeCommands = handledCommands;
  ProbeTransport transport(failureMode);
  Gaia::GaiaEmbeddedDeviceOptions options = {
    "acceptance", "queue-probe", "embedded_device", "arduino", "acceptance", nullptr, 1, 1, 4,
  };
  Gaia::GaiaEmbeddedDevice device(options, transport, registrations, 1);

  expect(device.beginSession(), "session starts");
  StaticJsonDocument<64> payload;
  payload["sequence"] = 7;
  expect(device.emitEvent("probe.event", payload.as<JsonObject>()), "device queues an event");

  const unsigned int expectedCheckIns = failureMode == 0 ? 2 : 3;
  const unsigned long deadline = millis() + 5000;
  while (transport.checkIns < expectedCheckIns && millis() < deadline) {
    device.loopOnce();
    delay(2);
  }

  expect(transport.valid, "request and result payloads remain valid");
  expect(transport.checkIns == expectedCheckIns, "polling reaches the final check-in");
  expect(transport.eventCounts[0] == 1, "initial check-in carries the queued event");
  if (failureMode != 0) {
    expect(transport.eventCounts[1] == 1, "failed delivery retains the event through session recovery");
    expect(transport.sessions == 2, "failure creates a replacement session");
  }
  expect(transport.eventCounts[expectedCheckIns - 1] == 0, "successful delivery clears the next check-in");
  expect(handledCommands == beforeCommands + 1, "recovered session executes its command once");
  expect(transport.results == 1, "command result is posted");
}

void runTests() {
  failures = 0;
  runQueueScenario();
  runRecoveryScenario(0);
  runRecoveryScenario(1);
  runRecoveryScenario(2);

  Serial.println(failures == 0 ? "GAIA_FIRMWARE_RECOVERY PASS" : "GAIA_FIRMWARE_RECOVERY FAIL");
}

void setup() {
  Serial.begin(115200);
  Serial.println("GAIA_FIRMWARE_RECOVERY READY");
}

void loop() {
  if (Serial.available() == 0) return;

  String command = Serial.readStringUntil('\n');
  command.trim();
  if (command == "run") runTests();
}
