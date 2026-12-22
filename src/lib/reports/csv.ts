export type CsvCell=string|number|null|undefined|{cents:number};

function cell(value:CsvCell){
  if(value===null||value===undefined)return "";
  // Money stays numeric, including negative corrections, so spreadsheet totals are right.
  if(typeof value==="object")return (value.cents/100).toFixed(2);
  if(typeof value==="number")return String(value);
  // Customer-entered text must never run as a spreadsheet formula.
  const text=/^[\s]*[=+\-@]/.test(value)||/^[\t\r\n]/.test(value)?`'${value}`:value;
  return `"${text.replaceAll('"','""')}"`;
}
/** The leading byte-order mark lets Excel read accented names correctly. */
export function toCsv(rows:CsvCell[][]){
  return "\uFEFF"+rows.map(row=>row.map(cell).join(",")).join("\r\n");
}
export function downloadCsv(name:string,content:string|Blob){
  const url=URL.createObjectURL(content instanceof Blob?content:new Blob([content],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");
  link.href=url;link.download=name;link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
