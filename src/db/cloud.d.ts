export function createCloud(adapter:{
  role:'receiver';
  backup:()=>Promise<unknown>;
  plan:(rows:unknown[])=>Promise<unknown>;
  review:(rows:unknown[])=>void;
}):{start():void;pause():void;schedule():void};
