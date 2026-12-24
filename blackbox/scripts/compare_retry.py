"""Compare two synthetic ingest_raw argument objects in memory. No network or files."""
import json
import sys

MESSAGE = ("id", "messageId", "message_id")
SESSION = ("conversationId", "conversation_id", "sessionId", "session_id", "chatId", "chat_id")


def index(batch):
    rows = batch["messages"]
    if not isinstance(rows, list) or not 1 <= len(rows) <= 500:
        raise ValueError
    result = {}
    for row in rows:
        message_signature = row["role"], row["timestamp"], row["content"]
        if (type(message_signature[0]) is not str or type(message_signature[1]) is not int or type(message_signature[2]) is not str
                or message_signature in result):
            raise ValueError
        result[message_signature] = row
    return result


def compare(first, retry):
    if first.get("source", "njj") != retry.get("source", "njj"):
        raise ValueError
    left, right = index(first), index(retry)
    shared = left.keys() & right.keys()
    if not shared:
        raise ValueError
    report = {"matched": len(shared), "only_first": len(left)-len(shared),
              "only_retry": len(right)-len(shared), "fields": {}}
    for fields, pairs, prefix in [
        (SESSION, [(first, retry)], "batch."),
        (MESSAGE + SESSION, [(left[k], right[k]) for k in shared], "message."),
    ]:
        for field in fields:
            if not any(field in row for pair in pairs for row in pair):
                continue
            values = [[row.get(field) for row in pair] for pair in pairs]
            types = {type(v) for pair in values for v in pair}
            if len(types) != 1 or not types <= {int, str} or any(
                    isinstance(v, str) and not v.strip() for pair in values for v in pair):
                status = "incomplete_or_invalid"
            elif any(a != b for a, b in values):
                status = "changed"
            elif field in MESSAGE and len({a for a, _ in values}) < len(values):
                status = "reused"
            else:
                status = "equal_in_sample"
            report["fields"][prefix+field] = {
                "type": "integer" if types == {int} else "string" if types == {str} else "other",
                "status": status,
            }
    return report


if __name__ == "__main__":
    try:
        data = sys.stdin.buffer.read(2_000_001)
        if len(data) > 2_000_000:
            raise ValueError
        batches = json.loads(data)
        if not isinstance(batches, list) or len(batches) != 2:
            raise ValueError
        print(json.dumps(compare(*batches)))
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        sys.exit("Unusable or ambiguous sample")
