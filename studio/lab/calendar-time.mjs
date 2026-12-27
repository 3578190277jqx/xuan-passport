// Date.parse rolls impossible calendar dates forward. Evidence must have
// a real calendar date and known timezone.
export function explicitTime(v){
 const m=typeof v==='string'&&v.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/);
 if(!m)return NaN;
 const [,year,month,day,hour,minute,second]=m,y=Number(year),mo=Number(month),d=Number(day);
 const leap=y%4===0&&(y%100!==0||y%400===0);
 const max=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][mo-1];
 if(!max||d<1||d>max||Number(hour)>23||Number(minute)>59||Number(second??0)>59)return NaN;
 return Date.parse(v.replace(' ','T'));
}
