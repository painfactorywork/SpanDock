require 'fiddle/import'
require 'json'
module Windows
 extend Fiddle::Importer
 dlload '/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics','/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation','/usr/lib/libproc.dylib'
 extern 'void* CGWindowListCopyWindowInfo(unsigned int,unsigned int)'
 extern 'void* CFPropertyListCreateData(void*,void*,long,unsigned long,void*)'
 extern 'void* CFDataGetBytePtr(void*)'
 extern 'long CFDataGetLength(void*)'
 extern 'int proc_pidpath(int,void*,unsigned int)'
end
list=Windows.CGWindowListCopyWindowInfo(17,0)
abort "no window server" if list.null?
data=Windows.CFPropertyListCreateData(nil,list,100,0,nil)
abort "no data" if data.null?
xml=Windows.CFDataGetBytePtr(data).to_s(Windows.CFDataGetLength(data))
require 'open3'
json,ok=Open3.capture2('/usr/bin/plutil','-convert','json','-o','-','-',stdin_data:xml)
abort unless ok.success?
paths={}
out={}
JSON.parse(json).each do |w|
 next unless w['kCGWindowLayer']==0 && w['kCGWindowAlpha'].to_f>0
 id=w['kCGWindowOwnerPID']
 path=paths[id] ||= begin
  buf="\0"*4096
  n=Windows.proc_pidpath(id,buf,buf.size)
  n>0 ? buf[0,n].force_encoding('UTF-8').scrub.split('/Contents/').first : ''
 end
 out[w['kCGWindowNumber']]=path if path.end_with?('.app')
end
puts JSON.generate(out)
