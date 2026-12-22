// Ephemeral R2 stand-in for offline previews and tests only.
export function localObjects() {
  let row;
  return {
    async get() {
      if(!row) return null;
      const {etag,body}=row;
      return {etag,arrayBuffer:async()=>body.slice().buffer};
    },
    async put(name,body,{onlyIf}) {
      if(onlyIf instanceof Headers ? row||onlyIf.get("If-None-Match")!=="*" : row?.etag!==onlyIf.etagMatches) return null;
      row={etag:crypto.randomUUID(),body:body.slice()};
      return {etag:row.etag};
    }
  };
}
export function localEnvironment(){
  return {BUCKET:localObjects(),SHOP_OPERATIONS_KEY:crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","")};
}
