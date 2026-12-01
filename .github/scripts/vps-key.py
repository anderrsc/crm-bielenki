# Grava em ~/vps_key a chave do secret VPS_SSH_KEY, consertando o formato colado:
# quebra de linha do Windows, traços a mais/menos, linhas juntadas, "Ø" no lugar de zero
# e a versão em uma linha só (base64 -w0).
import base64, os, re, textwrap

raw = os.environ["SSH_KEY"].replace("\r", "").strip()
raw = raw.translate(str.maketrans({"Ø": "0", "ø": "0", "∅": "0", "О": "O", "о": "o", " ": " "}))
raw = re.sub(r"[^\x00-\x7f]", "", raw)
if "BEGIN" not in raw:
    raw = base64.b64decode(re.sub(r"\s", "", raw)).decode()
body = re.sub(r"-+\s*(BEGIN|END)\s+OPENSSH\s+PRIVATE\s+KEY\s*-+", "", raw)
body = re.sub(r"[^A-Za-z0-9+/=]", "", body)
key = "-----BEGIN OPENSSH PRIVATE KEY-----\n" + "\n".join(textwrap.wrap(body, 70)) + "\n-----END OPENSSH PRIVATE KEY-----\n"
path = os.path.expanduser("~/vps_key")
with open(path, "w") as f:
    f.write(key)
os.chmod(path, 0o600)
