#!/usr/bin/env python3
import argparse
import json
import sys
import traceback


class GpiodV2Controller:
    def __init__(self, chip, output_lines, input_lines, use_input_bias=True):
        import gpiod
        from gpiod.line import Direction, Value

        self.value_type = Value
        try:
            from gpiod.line import Bias
            input_settings = (
                gpiod.LineSettings(direction=Direction.INPUT, bias=Bias.PULL_DOWN)
                if use_input_bias
                else gpiod.LineSettings(direction=Direction.INPUT)
            )
        except Exception:
            input_settings = gpiod.LineSettings(direction=Direction.INPUT)

        chip_path = chip if chip.startswith("/dev/") else f"/dev/{chip}"
        self.request = gpiod.request_lines(
            chip_path,
            consumer="gaia-pi-runtime",
            config={
                line: gpiod.LineSettings(
                    direction=Direction.OUTPUT,
                    output_value=Value.INACTIVE,
                )
                for line in output_lines
            } | dict.fromkeys(input_lines, input_settings),
        )

    def set(self, line, value):
        self.request.set_value(line, self.value_type.ACTIVE if value else self.value_type.INACTIVE)

    def read(self, line):
        return self.request.get_value(line) == self.value_type.ACTIVE

    def close(self):
        self.request.release()


class GpiodV1Controller:
    def __init__(self, chip, output_lines, input_lines):
        import gpiod

        self.gpiod = gpiod
        self.chip = gpiod.Chip(chip)
        self.output_lines = {}
        self.input_lines = {}
        for line in output_lines:
            gpio_line = self.chip.get_line(line)
            gpio_line.request(
                consumer="gaia-pi-runtime",
                type=gpiod.LINE_REQ_DIR_OUT,
                default_vals=[0],
            )
            self.output_lines[line] = gpio_line
        for line in input_lines:
            gpio_line = self.chip.get_line(line)
            gpio_line.request(
                consumer="gaia-pi-runtime",
                type=gpiod.LINE_REQ_DIR_IN,
            )
            self.input_lines[line] = gpio_line

    def set(self, line, value):
        self.output_lines[line].set_value(1 if value else 0)

    def read(self, line):
        return self.input_lines[line].get_value() == 1

    def close(self):
        for gpio_line in self.output_lines.values():
            gpio_line.set_value(0)
            gpio_line.release()
        for gpio_line in self.input_lines.values():
            gpio_line.release()
        self.chip.close()


def create_controller(chip, output_lines, input_lines):
    import gpiod

    if hasattr(gpiod, "request_lines"):
        try:
            return GpiodV2Controller(chip, output_lines, input_lines, use_input_bias=True)
        except Exception:
            if input_lines:
                print("GPIO helper warning: input pull-down bias was not accepted; retrying without bias", file=sys.stderr)
                return GpiodV2Controller(chip, output_lines, input_lines, use_input_bias=False)
            raise
    return GpiodV1Controller(chip, output_lines, input_lines)


def write(message):
    sys.stdout.write(json.dumps(message, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def handle_line_command(controller, message, output_lines, input_lines):
    command = message.get("command")
    if command == "set":
        line = int(message["line"])
        if line not in output_lines:
            raise ValueError(f"GPIO output line {line} was not requested")
        controller.set(line, bool(message.get("value")))
        return {}
    if command == "read":
        line = int(message["line"])
        if line not in input_lines:
            raise ValueError(f"GPIO input line {line} was not requested")
        return {"value": controller.read(line)}
    raise ValueError(f"Unsupported command: {command}")


def close_controller(controller, output_lines):
    for line in output_lines:
        controller.set(line, False)
    controller.close()


def close_on_exit(controller, output_lines):
    try:
        close_controller(controller, output_lines)
    except Exception:
        # Preserve the original command error or end-of-input result.
        pass


def main():
    parser = argparse.ArgumentParser(description="GAIA Raspberry Pi libgpiod helper")
    parser.add_argument("--chip", required=True)
    parser.add_argument("--line", action="append", type=int, default=[])
    parser.add_argument("--input-line", action="append", type=int, default=[])
    args = parser.parse_args()

    output_lines = sorted(set(args.line))
    input_lines = sorted(set(args.input_line))
    lines = sorted(set(output_lines + input_lines))
    if not lines:
        write({"type": "error", "error": "At least one --line or --input-line is required"})
        return 1

    controller = None
    try:
        controller = create_controller(args.chip, output_lines, input_lines)
        write({
            "type": "ready",
            "chip": args.chip,
            "lines": lines,
            "outputLines": output_lines,
            "inputLines": input_lines,
        })

        for raw in sys.stdin:
            raw = raw.strip()
            if not raw:
                continue

            try:
                message = json.loads(raw)
                message_id = str(message.get("id", ""))
                command = message.get("command")

                if command == "close":
                    close_controller(controller, output_lines)
                    controller = None
                    write({"id": message_id, "ok": True})
                    return

                response = handle_line_command(controller, message, output_lines, input_lines)
                write({"id": message_id, "ok": True, **response})
            except Exception as error:
                write({"id": str(message.get("id", "")) if "message" in locals() else "", "ok": False, "error": str(error)})
    except Exception as error:
        write({"type": "error", "error": str(error), "detail": traceback.format_exc(limit=2)})
        return 1
    finally:
        if controller is not None:
            close_on_exit(controller, output_lines)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
