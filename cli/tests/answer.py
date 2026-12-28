"""Runs a command in a terminal, and answers its questions: python3 answer.py '[["words of the question", "answer"], ...]' command..."""
import json, os, pty, select, sys, time

answers, command = json.loads(sys.argv[1]), sys.argv[2:]
pid, terminal = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
said, seen, deadline = b"", 0, time.time() + 60
while True:
    if time.time() > deadline:
        sys.stderr.write("\nToo long\n")
        os.kill(pid, 9)
        break
    ready, _, _ = select.select([terminal], [], [], 1)
    if ready:
        try:
            text = os.read(terminal, 65536)
        except OSError:
            break
        if not text:
            break
        said += text
        sys.stdout.buffer.write(text)
        sys.stdout.flush()
    if answers:
        at = said.find(answers[0][0].encode(), seen)
        # The question ends with a space, where the answer goes.
        if at >= 0 and said.rstrip(b"\x1b[0123456789;?GJKhl").endswith((b": ", b":")):
            seen = len(said)
            os.write(terminal, answers.pop(0)[1].encode() + b"\r")
_, status = os.waitpid(pid, 0)
if answers:
    sys.stderr.write("\nNobody has asked: %s\n" % answers)
sys.exit(3 if answers else os.waitstatus_to_exitcode(status) & 255)
