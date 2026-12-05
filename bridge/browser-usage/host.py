"""Native messaging receiver: quota numbers only; no URLs, cookies or credentials."""
import datetime, json, math, os, pathlib, struct, sys

def sanitize(message):
    provider=message.get('provider')
    if provider not in ('gemini-web','muse','claude-web'): raise ValueError('provider')
    rows=message.get('rows')
    if not isinstance(rows,list) or not 1<=len(rows)<=2: raise ValueError('rows')
    clean=[]
    for row in rows:
        scope=row.get('scope'); used=row.get('used_percent')
        scopes=('five_hour','seven_day') if provider=='claude-web' else ('plan','weekly')
        if scope not in scopes or isinstance(used,bool) or not isinstance(used,(int,float)) or not math.isfinite(used) or not 0<=used<=100: raise ValueError('quota')
        reset=row.get('reset_iso')
        if reset is not None:
            if not isinstance(reset,str) or len(reset)>40: raise ValueError('reset')
            datetime.datetime.fromisoformat(reset.replace('Z','+00:00'))
        clean.append({'scope':scope,'used_percent':used,'reset_iso':reset})
    return provider,{'observed_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'rows':clean}

def main():
    # Windows stdin/stdout must stay in binary mode for length-prefixed messages.
    import msvcrt
    msvcrt.setmode(sys.stdin.fileno(),os.O_BINARY);msvcrt.setmode(sys.stdout.fileno(),os.O_BINARY)
    config=json.loads(pathlib.Path(__file__).with_name('native-host.json').read_text(encoding='utf-8-sig'))
    if len(sys.argv)<2 or sys.argv[1] not in config['allowed_origins']:return
    header=sys.stdin.buffer.read(4)
    if len(header)!=4:return
    length=struct.unpack('<I',header)[0]
    if length>8192:return
    try:
        provider,data=sanitize(json.loads(sys.stdin.buffer.read(length)))
        directory=pathlib.Path(os.environ['USERPROFILE'])/'.dualdock';directory.mkdir(exist_ok=True)
        target=directory/(provider+'-usage.json');temporary=target.with_suffix('.tmp')
        temporary.write_text(json.dumps(data),encoding='utf-8');temporary.replace(target)
        output=b'{"ok":true}'
    except (ValueError,KeyError,OSError):output=b'{"ok":false}'
    sys.stdout.buffer.write(struct.pack('<I',len(output))+output);sys.stdout.buffer.flush()

if __name__=='__main__':main()
