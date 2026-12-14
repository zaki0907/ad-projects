import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileLark} from '../lib/calendar-lark.mjs';
import {addDays} from '../studio/model.mjs';
test('Lark takes an inclusive all-day end on write and returns an exclusive end on read',async()=>{
  const key='a'.repeat(64), due='2026-11-23',target={summary:'拍攝',start:{date:due},end:{date:addDays(due,1)}};
  const events=[{description:'AD Studio · '+key,event_id:'one',summary:'拍攝',start_time:{date:due},end_time:{date:'2026-11-25'}}];
  const methods=[];
  const api=async(_path,method,body)=>{
    if(!method)return {items:events};
    methods.push(method);assert.equal(body.end_time.date,due);
    events[0].end_time.date=addDays(body.end_time.date,1);
  };
  for(let i=0;i<2;i++)await reconcileLark(api,'cal',new Map([[key,target]]),Infinity);
  assert.deepEqual(methods,['PATCH']);
});
