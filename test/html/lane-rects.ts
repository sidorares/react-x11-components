// Where each box of class `t` is, and each piece of one that columns break,
// as Chromium 159 has it, from the corner of its case: written by a script
// from both engines' answers over generated documents, and nothing in it by
// hand.

/** By what they hold: a case's markup, and its rectangles in the order of its
 *  boxes, a box's pieces apart by a space. */
export const LANE_RECTS: Record<string, [string, string][]> = {
  ratios: [
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:max-content"><div class=t style="grid-row:1;;aspect-ratio:1"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,110,160 | 0,0,100,100 | 100,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:max-content"><div class=t style="grid-row:1;;aspect-ratio:1;width:20px"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,30,160 | 0,0,20,20 | 20,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:max-content"><div class=t style="grid-row:1;align-self:stretch;aspect-ratio:1;min-width:0;min-height:0"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,110,160 | 0,0,100,100 | 100,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:max-content"><div class=t style="grid-row:1;align-self:start;aspect-ratio:1"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,40,160 | 0,0,30,30 | 30,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:max-content"><div class=t style="grid-row:1;align-self:start;aspect-ratio:1;justify-self:stretch"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,10,160 | 0,0,0,0 | 0,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:max-content"><div class=t style="grid-row:1;align-self:end;aspect-ratio:1;min-width:0;min-height:0"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,40,160 | 0,70,30,30 | 30,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:max-content"><div class=t style="grid-row:1;;aspect-ratio:2;max-width:70px"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,10,60 | 0,0,0,0 | 0,0,10,0 | 0,0,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:max-content"><div class=t style="grid-row:1;;aspect-ratio:1;justify-self:stretch"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,40,90 | 0,0,30,30 | 30,0,10,30 | 0,30,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:max-content"><div class=t style="grid-row:1;align-self:stretch;aspect-ratio:1;height:30px"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,40,90 | 0,0,30,30 | 30,0,10,30 | 0,30,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:max-content"><div class=t style="grid-row:1;align-self:start;aspect-ratio:2;max-width:70px"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,40,80 | 0,0,30,20 | 30,0,10,20 | 0,20,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:max-content"><div class=t style="grid-row:1;align-self:start;aspect-ratio:1;margin:auto 0"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,10,60 | 0,0,0,0 | 0,0,10,0 | 0,0,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:max-content"><div class=t style="grid-row:1;align-self:end;aspect-ratio:1;height:30px"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,40,90 | 0,0,30,30 | 30,0,10,30 | 0,30,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:400px"><div class=t style="grid-row:1;;aspect-ratio:1;height:100%"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,160 | 0,0,100,100 | 100,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:400px"><div class=t style="grid-row:1;;aspect-ratio:1;margin:auto 0"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,160 | 0,35,30,30 | 30,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:400px"><div class=t style="grid-row:1;align-self:stretch;aspect-ratio:1;width:20px"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,160 | 0,0,20,100 | 20,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:400px"><div class=t style="grid-row:1;align-self:start;aspect-ratio:1;height:100%"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,160 | 0,0,100,100 | 100,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:400px"><div class=t style="grid-row:1;align-self:end;aspect-ratio:1"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,160 | 0,100,0,0 | 0,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:100px 60px;width:400px"><div class=t style="grid-row:1;align-self:end;aspect-ratio:1;width:20px"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,160 | 0,80,20,20 | 20,0,10,100 | 0,100,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:400px"><div class=t style="grid-row:1;;aspect-ratio:1;min-width:0;min-height:0"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,60 | 0,0,0,0 | 0,0,10,0 | 0,0,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:400px"><div class=t style="grid-row:1;align-self:stretch;aspect-ratio:1"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,90 | 0,0,30,30 | 30,0,10,30 | 0,30,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:400px"><div class=t style="grid-row:1;align-self:stretch;aspect-ratio:1;justify-self:stretch"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,60 | 0,0,0,0 | 0,0,10,0 | 0,0,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:400px"><div class=t style="grid-row:1;align-self:start;aspect-ratio:1;min-width:0;min-height:0"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,90 | 0,0,30,30 | 30,0,10,30 | 0,30,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:400px"><div class=t style="grid-row:1;align-self:end;aspect-ratio:2;max-width:70px"></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,60 | 0,0,0,0 | 0,0,10,0 | 0,0,10,5',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:auto 60px;width:400px"><div class=t style="grid-row:1;align-self:end;aspect-ratio:1;justify-self:stretch"><div style="width:30px;height:20px"></div></div><div class=t style="grid-row:1;width:10px"></div><div class=t style="grid-row:2;width:10px;height:5px"></div></div>',
      '0,0,400,90 | 0,0,30,30 | 30,0,10,30 | 0,30,10,5',
    ],
  ],
  subgrids: [
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:1;grid-template-rows:subgrid;grid-template-columns:auto 10px;"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,70,150 | 0,0,70,60 | 0,0,60,60 | 60,0,10,60',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;grid-template-columns:auto 10px;"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div></div>',
      '0,0,70,150 | 0,0,70,150 | 0,0,70,150 | 0,0,60,60 | 60,0,10,60',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:2;grid-template-rows:subgrid;grid-template-columns:max-content 10px;border:2px solid"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,100,150 | 0,60,100,90 | 2,62,86,86 | 88,62,10,86',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:1;grid-template-rows:subgrid;grid-template-columns:auto 10px;padding:7px 0 3px"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,60,150 | 0,0,60,60 | 0,7,50,50 | 50,7,10,50',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;padding:7px 0 3px"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;grid-template-columns:auto 10px;padding:7px 0 3px"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div></div>',
      '0,0,56,150 | 0,0,56,150 | 0,7,56,140 | 0,14,46,46 | 46,14,10,46',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:400px;"><div class=t style="display:grid;grid-row:2;grid-template-rows:subgrid;grid-template-columns:max-content 10px;"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,400,150 | 0,60,400,90 | 0,60,90,90 | 90,60,10,90',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:400px;"><div class=t style="display:grid;grid-row:1;grid-template-rows:subgrid;grid-template-columns:auto 10px;border:2px solid"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,400,150 | 0,0,400,60 | 2,2,386,386 | 388,2,10,56',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:400px;"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;border:2px solid"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;grid-template-columns:auto 10px;border:2px solid"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div></div>',
      '0,0,400,150 | 0,0,400,150 | 2,2,396,146 | 4,4,382,382 | 386,4,10,56',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:60px 90px;width:400px;"><div class=t style="display:grid;grid-row:2;grid-template-rows:subgrid;grid-template-columns:max-content 10px;padding:7px 0 3px"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,400,150 | 0,60,400,90 | 0,67,80,80 | 80,67,10,80',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:1;grid-template-rows:subgrid;grid-template-columns:auto 10px;"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,70,150 | 0,0,70,60 | 0,0,60,60 | 60,0,10,60',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;grid-template-columns:auto 10px;"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div></div>',
      '0,0,70,150 | 0,0,70,150 | 0,0,70,150 | 0,0,60,60 | 60,0,10,60',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:2;grid-template-rows:subgrid;grid-template-columns:max-content 10px;border:2px solid"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,100,150 | 0,60,100,90 | 2,62,86,86 | 88,62,10,86',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:1;grid-template-rows:subgrid;grid-template-columns:auto 10px;padding:7px 0 3px"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,60,150 | 0,0,60,60 | 0,7,50,50 | 50,7,10,50',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:max-content;"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;padding:7px 0 3px"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;grid-template-columns:auto 10px;padding:7px 0 3px"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div></div>',
      '0,0,56,150 | 0,0,56,150 | 0,7,56,140 | 0,14,46,46 | 46,14,10,46',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:400px;"><div class=t style="display:grid;grid-row:2;grid-template-rows:subgrid;grid-template-columns:max-content 10px;"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,400,150 | 0,60,100,90 | 0,60,90,90 | 90,60,10,90',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:400px;"><div class=t style="display:grid;grid-row:1;grid-template-rows:subgrid;grid-template-columns:auto 10px;border:2px solid"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,400,150 | 0,0,70,60 | 2,2,56,56 | 58,2,10,56',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:400px;"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;border:2px solid"><div class=t style="display:grid;grid-row:1/-1;grid-template-rows:subgrid;grid-template-columns:auto 10px;border:2px solid"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div></div>',
      '0,0,400,150 | 0,0,74,150 | 2,2,70,146 | 4,4,56,56 | 60,4,10,56',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:60px 90px;width:400px;"><div class=t style="display:grid;grid-row:2;grid-template-rows:subgrid;grid-template-columns:max-content 10px;padding:7px 0 3px"><div class=t style="aspect-ratio:1;min-width:0;min-height:0;grid-column:1"></div><div class=t></div></div></div>',
      '0,0,400,150 | 0,60,90,90 | 0,67,80,80 | 80,67,10,80',
    ],
  ],
  vertical: [
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:0;width:0;justify-items:baseline;grid-template-columns:minmax(auto,0px)"><div class=t style="writing-mode:vertical-lr;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-lr;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,0 | 0,0,50,50 | 50,50,50,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:0;width:0;justify-items:start;grid-template-columns:100px"><div class=t style="writing-mode:vertical-lr;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-lr;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,0 | 0,0,50,50 | 0,50,50,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:30px;width:0;justify-items:normal;grid-template-columns:auto"><div class=t style="writing-mode:vertical-lr;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-lr;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,30 | 0,0,50,50 | 0,50,50,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:120px;width:0;justify-items:normal;grid-template-columns:minmax(auto,0px)"><div class=t style="writing-mode:vertical-lr;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-lr;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,120 | 0,0,25,50 | 0,50,25,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:auto;width:0;justify-items:baseline;grid-template-columns:100px"><div class=t style="writing-mode:vertical-lr;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-lr;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,100 | 0,0,50,50 | 50,50,50,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:auto;width:0;justify-items:start;grid-template-columns:auto"><div class=t style="writing-mode:vertical-lr;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-lr;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,100 | 0,0,50,50 | 0,50,50,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:0;width:0;justify-items:start;grid-template-columns:minmax(auto,0px)"><div class=t style="writing-mode:vertical-rl;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-rl;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,0 | 0,0,50,50 | 0,50,50,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:30px;width:0;justify-items:normal;grid-template-columns:100px"><div class=t style="writing-mode:vertical-rl;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-rl;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,30 | 0,0,100,50 | 0,50,100,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:120px;width:0;justify-items:baseline;grid-template-columns:auto"><div class=t style="writing-mode:vertical-rl;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-rl;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,120 | 0,0,50,50 | 50,50,50,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:auto;width:0;justify-items:baseline;grid-template-columns:minmax(auto,0px)"><div class=t style="writing-mode:vertical-rl;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-rl;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,100 | -25,0,50,50 | 25,50,50,50',
    ],
    [
      '<div class=t style="display:grid-lanes;font-size:0;height:auto;width:0;justify-items:start;grid-template-columns:100px"><div class=t style="writing-mode:vertical-rl;padding-left:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:top"></i></div><div class=t style="writing-mode:vertical-rl;padding-right:25px"><i style="display:inline-block;width:25px;height:50px;vertical-align:bottom"></i></div></div><div style="height:130px"></div>',
      '0,0,0,100 | 0,0,50,50 | 0,50,50,50',
    ],
  ],
  forced: [
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:0px"></div><div class=t style="display:block"><div class=t style="height:50px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:0px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 0,0,20,100 20,0,20,80 | 0,0,10,50 | 20,0,10,60 | 20,60,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:30px"></div><div class=t style="display:block"><div class=t style="height:100px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:0px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 0,30,20,70 20,0,20,100 40,0,20,80 | 0,30,10,70 20,0,10,30 | 40,0,10,60 | 40,60,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:0px"></div><div class=t style="display:block"><div class=t style="height:150px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:20px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 0,0,20,100 20,0,20,100 40,0,20,100 | 0,0,10,100 20,0,10,50 | 40,20,10,60 | 40,80,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:30px"></div><div class=t style="display:flex"><div class=t style="height:50px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:20px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 20,0,20,80 | 20,0,7,50 | 27,20,7,60 | 33,0,7,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:0px"></div><div class=t style="display:flex"><div class=t style="height:150px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:0px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 20,0,20,100 40,0,20,50 | 20,0,7,100 40,0,7,50 | 27,0,7,60 | 33,0,7,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:30px"></div><div class=t style="display:flex;flex-wrap:wrap"><div class=t style="height:50px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:0px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 20,0,20,80 | 20,0,10,50 | 30,0,10,60 | 20,60,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:0px"></div><div class=t style="display:flex;flex-wrap:wrap"><div class=t style="height:100px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:20px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 20,0,20,100 40,0,20,20 | 20,0,10,100 | 30,20,10,60 | 40,0,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:30px"></div><div class=t style="display:flex;flex-wrap:wrap"><div class=t style="height:150px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:20px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 20,0,20,100 40,0,20,70 | 20,0,10,100 40,0,10,50 | 30,20,10,60 | 40,50,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:0px"></div><div class=t style="display:flex;flex-direction:column"><div class=t style="height:100px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:0px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 0,0,20,100 20,0,20,80 | 0,0,10,100 | 20,0,10,60 | 20,60,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:30px"></div><div class=t style="display:flex;flex-direction:column"><div class=t style="height:150px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:0px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 0,30,20,70 20,0,20,100 40,0,20,80 | 0,30,10,70 20,0,10,80 | 40,0,10,60 | 40,60,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:0px"></div><div class=t style="display:grid"><div class=t style="height:50px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:20px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 0,0,20,100 20,0,20,100 | 0,0,10,50 | 20,20,10,60 | 20,80,10,20',
    ],
    [
      '<div class=t style="margin-top:150px;columns:5;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:0px"></div><div class=t style="display:grid"><div class=t style="height:150px;width:10px"></div><div class=t style="height:60px;width:10px;margin-top:0px;break-before:column"></div><div class=t style="height:20px;width:10px"></div></div></div>',
      '0,0,100,100 | 0,0,20,100 20,0,20,100 40,0,20,80 | 0,0,10,100 20,0,10,50 | 40,0,10,60 | 40,60,10,20',
    ],
  ],
  gaps: [
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;gap:10px"><div class=t style="height:95px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,80 | 0,0,20,95 | 100,0,20,50 | 100,60,20,40 200,0,20,20 | 200,30,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;gap:10px"><div class=t style="height:90px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;contain:size;margin-bottom:0px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,100 300,0,100,50 | 0,0,20,90 | 100,0,20,50 | 200,0,20,60 | 300,0,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;gap:10px"><div class=t style="height:100px;width:20px;margin-bottom:0px"></div><div class=t style="height:30px;width:20px;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,50 | 0,0,20,100 | 100,0,20,30 | 100,40,20,60 | 200,0,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;gap:10px"><div class=t style="height:70px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:40px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;contain:size;margin-bottom:0px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,100 300,0,100,50 | 0,0,20,70 | 100,0,20,40 | 200,0,20,60 | 300,0,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;height:300px;justify-content:space-between;gap:10px"><div class=t style="height:90px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,100 | 0,0,20,90 | 100,0,20,50 | 100,67,20,33 200,0,20,27 | 200,43,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;height:300px;justify-content:space-between;gap:10px"><div class=t style="height:100px;width:20px;margin-bottom:0px"></div><div class=t style="height:30px;width:20px;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,100 | 0,0,20,100 | 100,0,20,30 | 100,50,20,50 200,0,20,10 | 200,30,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;height:300px;justify-content:center;gap:10px"><div class=t style="height:95px;width:20px;margin-bottom:6px"></div><div class=t style="height:50px;width:20px;margin-bottom:6px"></div><div class=t style="height:60px;width:20px;margin-bottom:6px"></div><div class=t style="height:50px;width:20px;margin-bottom:6px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,100 | 0,0,20,92 | 100,0,20,48 | 100,64,20,36 200,0,20,22 | 200,38,20,48',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;height:300px;justify-content:center;gap:10px"><div class=t style="height:92px;width:20px;margin-bottom:6px"></div><div class=t style="height:120px;width:20px;margin-bottom:6px"></div><div class=t style="height:60px;width:20px;margin-bottom:6px"></div><div class=t style="height:50px;width:20px;margin-bottom:6px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,100 | 0,0,20,70 | 0,86,20,14 100,0,20,78 | 100,94,20,6 200,0,20,40 | 200,56,20,38',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;height:300px;justify-content:center;gap:10px"><div class=t style="height:70px;width:20px;margin-bottom:6px"></div><div class=t style="height:40px;width:20px;margin-bottom:6px"></div><div class=t style="height:60px;width:20px;margin-bottom:6px"></div><div class=t style="height:50px;width:20px;margin-bottom:6px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,100 | 0,13,20,70 | 0,99,20,1 100,0,20,39 | 100,55,20,45 200,0,20,15 | 200,31,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;height:220px;gap:10px"><div class=t style="height:90px;width:20px;margin-bottom:6px"></div><div class=t style="height:50px;width:20px;margin-bottom:6px"></div><div class=t style="height:60px;width:20px;margin-bottom:6px"></div><div class=t style="height:50px;width:20px;margin-bottom:6px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,20 | 0,0,20,90 | 100,0,20,50 | 55,0,20,60 | 55,76,20,24 155,0,20,26',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;height:220px;gap:10px"><div class=t style="height:100px;width:20px;margin-bottom:0px"></div><div class=t style="height:30px;width:20px;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,20 | 0,0,20,100 | 100,0,20,30 | 100,40,20,60 | 55,0,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;height:220px;gap:10px"><div class=t style="height:70px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:40px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;contain:size;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;contain:size;margin-bottom:0px"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,20 | 0,0,20,70 | 100,0,20,40 | 200,0,20,60 | 55,0,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-wrap:wrap;width:30px;gap:10px"><div class=t style="height:90px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div></div></div>',
      '0,0,30,100 100,0,30,100 200,0,30,80 | 0,0,20,90 | 100,0,20,50 | 100,60,20,40 200,0,20,20 | 200,30,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-wrap:wrap;width:30px;gap:10px"><div class=t style="height:92px;width:20px;margin-bottom:0px"></div><div class=t style="height:120px;width:20px;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div></div></div>',
      '0,0,30,100 100,0,30,100 200,0,30,100 300,0,30,50 | 0,0,20,92 | 100,0,20,100 200,0,20,20 | 200,30,20,60 | 300,0,20,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:500px;height:100px"><div class=t style="display:flex;flex-wrap:wrap;width:30px;gap:10px"><div class=t style="height:70px;width:20px;margin-bottom:0px"></div><div class=t style="height:40px;width:20px;margin-bottom:0px"></div><div class=t style="height:60px;width:20px;margin-bottom:0px"></div><div class=t style="height:50px;width:20px;margin-bottom:0px"></div></div></div>',
      '0,0,30,100 100,0,30,100 200,0,30,50 | 0,0,20,70 | 0,80,20,20 100,0,20,20 | 100,30,20,60 | 200,0,20,50',
    ],
  ],
  fieldsets: [
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;flex-flow:column;justify-content:center;align-items:center;min-height:200px"><div class=t style="width:50px;height:100px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,202 | 76,1,50,100 | 76,101,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;flex-flow:column;align-content:end;min-height:200px"><div class=t style="width:50px;flex:1;min-height:30px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,202 | 1,1,50,30 | 1,31,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;flex-flow:column;;max-height:60px"><div class=t style="width:50px;height:100px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,62 | 1,1,50,50 | 1,51,50,10',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;flex-flow:column;justify-content:end;align-content:center;max-height:60px"><div class=t style="width:50px;flex:1;min-height:30px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,52 | 1,1,50,30 | 1,31,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;justify-content:center;align-items:center;height:200px"><div class=t style="width:50px;height:100px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,202 | 51,51,50,100 | 101,91,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;align-content:end;height:200px"><div class=t style="width:50px;flex:1;min-height:30px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,202 | 1,1,150,200 | 151,1,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;;min-height:200px;padding:10px"><div class=t style="width:50px;height:100px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,222,222 | 11,11,50,100 | 61,11,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;justify-content:end;align-content:center;min-height:200px;padding:10px"><div class=t style="width:50px;flex:1;min-height:30px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,222,222 | 11,11,150,30 | 161,11,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;flex-wrap:wrap;align-content:end;min-height:200px"><div class=t style="width:50px;height:100px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,202 | 1,1,50,100 | 51,1,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;flex-wrap:wrap;;min-height:200px"><div class=t style="width:50px;flex:1;min-height:30px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,202 | 1,1,150,30 | 151,1,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:flex;flex-wrap:wrap;justify-content:end;align-content:center;max-height:60px"><div class=t style="width:50px;height:100px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,62 | 101,-19,50,100 | 151,-19,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:grid;justify-content:center;align-items:center;max-height:60px"><div class=t style="width:50px;flex:1;min-height:30px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,52 | 76,1,50,30 | 76,31,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:grid;align-content:end;height:200px"><div class=t style="width:50px;height:100px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,202 | 1,81,50,100 | 1,181,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:grid;;height:200px"><div class=t style="width:50px;flex:1;min-height:30px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,202,202 | 1,1,50,105 | 1,106,50,20',
    ],
    [
      '<fieldset class=t style="margin:0;padding:0;border:1px solid;width:200px;display:grid;justify-content:end;align-content:center;min-height:200px;padding:10px"><div class=t style="width:50px;height:100px"></div><div class=t style="width:50px;height:20px"></div></fieldset>',
      '0,0,222,222 | 161,11,50,100 | 161,111,50,20',
    ],
  ],
  lanes: [
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:30px 30px;gap:5px;fit-tolerance:10%;width:max-content"><div class=t style="width:40px"></div><div class=t style="width:30px"></div><div class=t style="width:50px"></div><div class=t style="width:20px"></div><div class=t style="width:60px"></div></div>',
      '0,0,130,65 | 0,0,40,30 | 0,35,30,30 | 35,35,50,30 | 45,0,20,30 | 70,0,60,30',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:30px 30px;gap:5px;fit-tolerance:10%;"><div class=t style="width:40px"></div><div class=t style="width:30px"></div><div class=t style="width:50px"></div><div class=t style="width:20px"></div><div class=t style="width:60px"></div></div>',
      '0,0,130,65 | 0,0,40,30 | 0,35,30,30 | 35,35,50,30 | 45,0,20,30 | 70,0,60,30',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:30px 30px;gap:5px;fit-tolerance:0;width:200px"><div class=t style="width:40px"></div><div class=t style="width:30px"></div><div class=t style="width:50px"></div><div class=t style="width:20px"></div><div class=t style="width:60px"></div></div>',
      '0,0,200,65 | 0,0,40,30 | 0,35,30,30 | 35,35,50,30 | 45,0,20,30 | 70,0,60,30',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:30px 30px;gap:5px;fit-tolerance:30px;width:max-content"><div class=t style="width:40px"></div><div class=t style="width:30px"></div><div class=t style="width:50px"></div><div class=t style="width:20px"></div><div class=t style="width:60px"></div></div>',
      '0,0,120,65 | 0,0,40,30 | 0,35,30,30 | 45,0,50,30 | 35,35,20,30 | 60,35,60,30',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:30px 30px;gap:5px;fit-tolerance:30px;"><div class=t style="width:40px"></div><div class=t style="width:30px"></div><div class=t style="width:50px"></div><div class=t style="width:20px"></div><div class=t style="width:60px"></div></div>',
      '0,0,120,65 | 0,0,40,30 | 0,35,30,30 | 45,0,50,30 | 35,35,20,30 | 60,35,60,30',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;grid-template-rows:20px 30%;gap:5px;width:100px;height:min-content"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,25 | 0,0,40,30 | 0,25,30,10 | 45,0,30,20',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;grid-template-rows:repeat(auto-fill,20px);gap:5px;width:100px;"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,20 | 0,0,40,30 | 45,0,30,10 | 80,0,30,20',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;grid-template-rows:repeat(auto-fill,20px);gap:5px;width:100px;min-height:90px"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,95 | 0,0,40,30 | 0,25,30,10 | 0,50,30,20',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;grid-template-rows:auto 1fr;gap:5px;width:100px;height:min-content"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,5 | 0,0,40,30 | 0,35,30,10 | 45,0,30,30',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;contain-intrinsic-size:50px 60px;grid-template-rows:20px 30%;gap:5px;width:100px;"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,60 | 0,0,40,30 | 0,25,30,10 | 45,0,30,20',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;contain-intrinsic-size:50px 60px;grid-template-rows:20px 30%;gap:5px;width:100px;min-height:90px"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,90 | 0,0,40,30 | 0,25,30,10 | 45,0,30,20',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;contain-intrinsic-size:50px 60px;grid-template-rows:repeat(auto-fill,20px);gap:5px;width:100px;height:min-content"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,60 | 0,0,40,30 | 0,25,30,10 | 45,0,30,20',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;contain-intrinsic-size:50px 60px;grid-template-rows:auto 1fr;gap:5px;width:100px;"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,60 | 0,0,40,30 | 0,35,30,10 | 45,0,30,30',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;contain-intrinsic-size:50px 60px;grid-template-rows:auto 1fr;gap:5px;width:100px;min-height:90px"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,90 | 0,0,40,30 | 0,35,30,10 | 45,0,30,30',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:0.25fr 0.5fr;width:100px"><div class=t style="width:30px;height:60px;grid-row:span 2"></div><div class=t style="width:20px;height:10px"></div></div>',
      '0,0,100,60 | 0,0,30,60 | 30,0,20,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:0.5fr 1fr;width:100px"><div class=t style="width:30px;height:60px;grid-row:span 2"></div><div class=t style="width:20px;height:10px"></div></div>',
      '0,0,100,60 | 0,0,30,60 | 30,0,20,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:2fr 1fr;width:100px"><div class=t style="width:30px;height:60px;grid-row:span 2"></div><div class=t style="width:20px;height:10px"></div></div>',
      '0,0,100,60 | 0,0,30,60 | 30,0,20,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:repeat(auto-fit,30px);gap:10px;width:190px;height:190px;justify-content:start;align-content:end"><div class=t style="width:20px;height:20px;grid-row:span 1"></div><div class=t style="width:10px;height:10px"></div></div>',
      '0,0,190,190 | 0,120,20,20 | 0,160,10,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:repeat(auto-fit,30px);gap:10px;width:190px;height:190px;justify-content:start;align-content:end"><div class=t style="width:20px;height:20px;grid-row:span 3"></div><div class=t style="width:10px;height:10px"></div></div>',
      '0,0,190,190 | 0,40,20,20 | 0,160,10,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-columns:repeat(auto-fit,30px);gap:10px;width:190px;height:190px;justify-content:start;align-content:end"><div class=t style="width:20px;height:20px;grid-column:span 2"></div><div class=t style="width:10px;height:10px"></div></div>',
      '0,0,190,190 | 0,170,20,20 | 80,170,10,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:repeat(auto-fill,30px);gap:10px;width:190px;height:190px;justify-content:start;align-content:end"><div class=t style="width:20px;height:20px;grid-row:span 1"></div><div class=t style="width:10px;height:10px"></div></div>',
      '0,0,190,190 | 0,0,20,20 | 0,40,10,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:repeat(auto-fill,30px);gap:10px;width:190px;height:190px;justify-content:start;align-content:end"><div class=t style="width:20px;height:20px;grid-row:span 3"></div><div class=t style="width:10px;height:10px"></div></div>',
      '0,0,190,190 | 0,0,20,20 | 0,120,10,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-columns:repeat(auto-fill,30px);gap:10px;width:190px;height:190px;justify-content:start;align-content:end"><div class=t style="width:20px;height:20px;grid-column:span 2"></div><div class=t style="width:10px;height:10px"></div></div>',
      '0,0,190,190 | 0,170,20,20 | 80,170,10,10',
    ],
    [
      '<div class=t style="display:grid-lanes;grid-template-rows:20px 30%;gap:5px;width:100px"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,55 | 0,0,40,30 | 0,25,30,10 | 45,0,30,20',
    ],
    [
      '<div class=t style="display:grid-lanes;contain:size;grid-template-rows:30% 20px;gap:5px;width:100px"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,25 | 0,0,40,30 | 0,13,30,10 | 45,0,30,8',
    ],
    [
      '<div class=t style="display:grid;grid-template-rows:50% 50%;gap:5px;width:100px"><div class=t style="width:40px;height:30px"></div><div class=t style="width:30px;height:10px"></div><div class=t style="width:30px"></div></div>',
      '0,0,100,50 | 0,0,40,30 | 0,30,30,10 | 0,60,30,0',
    ],
  ],
  positioned: [
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;flex-direction:column;justify-content:flex-end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '75,-20,10,60 | 25,0,10,90 | 25,90,10,10 50,0,10,100 75,0,10,40',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;flex-direction:column;justify-content:flex-end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,-20,10,60 | 25,0,10,90 | 25,90,10,10 50,0,10,100 75,0,10,40',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;flex-direction:column;justify-content:flex-end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '75,5,10,60 | 25,0,10,90 | 25,90,10,10 50,0,10,100 75,0,10,40',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;flex-direction:column;justify-content:flex-end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '75,10,10,60 | 25,30,10,70 50,0,10,20 | 50,20,10,80 75,0,10,70',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;flex-direction:column;justify-content:flex-end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,10,10,60 | 25,30,10,70 50,0,10,20 | 50,20,10,80 75,0,10,70',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;flex-direction:column;justify-content:flex-end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '75,5,10,60 | 25,30,10,70 50,0,10,20 | 50,20,10,80 75,0,10,70',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;flex-direction:column;justify-content:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,40,10,60 | 0,50,10,50 25,0,10,40 | 25,40,10,60 50,0,10,90',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;flex-direction:column;justify-content:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,40,10,60 | 0,50,10,50 25,0,10,40 | 25,40,10,60 50,0,10,90',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;flex-direction:column;justify-content:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,5,10,60 | 0,50,10,50 25,0,10,40 | 25,40,10,60 50,0,10,90',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;flex-direction:column;justify-content:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,70,10,60 | 0,80,10,20 25,0,10,70 | 25,70,10,30 50,0,10,100 75,0,10,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;flex-direction:column;justify-content:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,70,10,60 | 0,80,10,20 25,0,10,70 | 25,70,10,30 50,0,10,100 75,0,10,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;flex-direction:column;justify-content:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,5,10,60 | 0,80,10,20 25,0,10,70 | 25,70,10,30 50,0,10,100 75,0,10,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:grid;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,40,10,60 | 0,25,10,75 25,0,10,15 | 25,65,10,35 50,0,10,100 75,0,10,15',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:grid;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,40,10,60 | 0,25,10,75 25,0,10,15 | 25,65,10,35 50,0,10,100 75,0,10,15',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:grid;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,5,10,60 | 0,25,10,75 25,0,10,15 | 25,65,10,35 50,0,10,100 75,0,10,15',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:grid;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,70,10,60 | 0,55,10,45 25,0,10,45 | 25,95,10,5 50,0,10,100 75,0,10,45',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:grid;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,70,10,60 | 0,55,10,45 25,0,10,45 | 25,95,10,5 50,0,10,100 75,0,10,45',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:grid;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,5,10,60 | 0,55,10,45 25,0,10,45 | 25,95,10,5 50,0,10,100 75,0,10,45',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:grid;align-items:end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '75,-20,10,60 | 0,50,10,50 25,0,10,40 | 25,90,10,10 50,0,10,100 75,0,10,40',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:grid;align-items:end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,-20,10,60 | 0,50,10,50 25,0,10,40 | 25,90,10,10 50,0,10,100 75,0,10,40',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:grid;align-items:end;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '75,5,10,60 | 0,50,10,50 25,0,10,40 | 25,90,10,10 50,0,10,100 75,0,10,40',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,40,10,60 | 25,25,10,75 50,0,10,15 | 10,95,10,5 35,0,10,100 60,0,10,45',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,40,10,60 | 25,25,10,75 50,0,10,15 | 10,95,10,5 35,0,10,100 60,0,10,45',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:0px"></div><div style="display:flex;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,5,10,60 | 25,25,10,75 50,0,10,15 | 10,95,10,5 35,0,10,100 60,0,10,45',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,70,10,60 | 25,55,10,45 50,0,10,45 | 35,25,10,75 60,0,10,75',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;left:3px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '3,70,10,60 | 25,55,10,45 50,0,10,45 | 35,25,10,75 60,0,10,75',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="height:30px"></div><div style="display:flex;align-items:center;height:340px;width:20px"><div class=t style="position:absolute;width:10px;height:60px;top:5px"></div><div class=t style="height:90px;width:10px"></div><div class=t style="height:150px;width:10px"></div></div></div>',
      '25,5,10,60 | 25,55,10,45 50,0,10,45 | 35,25,10,75 60,0,10,75',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:0px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;top:-60px"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 10,0,10,100 35,0,10,40 | 10,0,10,80 | 35,0,10,40 | 10,-60,10,50',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:10px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;top:-60px"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 10,10,10,90 35,0,10,40 | 10,10,10,80 | 35,0,10,40 | 10,-50,10,50',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:60px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;top:-60px"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 35,0,10,100 60,0,10,40 | 35,0,10,80 | 60,0,10,40 | 10,40,10,50',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:0px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 10,0,10,100 35,0,10,40 | 10,0,10,80 | 35,0,10,40 | 35,40,10,50',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:10px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 10,10,10,90 35,0,10,40 | 10,10,10,80 | 35,0,10,40 | 35,40,10,50',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:60px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 35,0,10,100 60,0,10,40 | 35,0,10,80 | 60,0,10,40 | 60,40,10,50',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:0px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;bottom:-20px"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 10,0,10,100 35,0,10,40 | 10,0,10,80 | 35,0,10,40 | 35,10,10,50',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:10px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;bottom:-20px"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 10,10,10,90 35,0,10,40 | 10,10,10,80 | 35,0,10,40 | 35,10,10,50',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:100px;height:100px;position:relative"><div style="display:flex;flex-flow:column wrap;height:300px;width:20px"><div class=t style="width:10px"><div class=t style="contain:size;height:70px"></div><div class=t style="contain:size;height:40px"></div></div><div class=t style="width:10px;height:150px"></div><div class=t style="width:10px;position:relative;margin-top:60px"><div class=t style="contain:size;height:80px"></div><div class=t style="contain:size;height:40px"></div><div class=t style="position:absolute;width:10px;height:50px;bottom:-20px"></div></div></div></div>',
      '0,0,10,100 25,0,10,40 | 0,0,10,70 | 25,0,10,40 | 25,40,10,60 50,0,10,90 | 35,0,10,100 60,0,10,40 | 35,0,10,80 | 60,0,10,40 | 60,10,10,50',
    ],
  ],
  rows: [
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid;grid-auto-flow:column;justify-content:start;grid-template-rows:auto 20px;row-gap:10px;width:100px"><div class=t style="grid-row:1/span 1;width:40px;margin:5px 0"><div class=t style="height:20px"></div><div class=t style="height:20px;break-before:column"></div></div><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:80px;"></div></div></div>',
      '0,0,100,100 100,0,100,50 | 0,5,40,95 100,0,40,20 | 0,5,40,20 | 100,0,40,20 | 40,0,40,100 140,0,40,20 | 140,30,80,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid;grid-auto-flow:column;justify-content:start;grid-template-rows:40px auto 20px;;width:100px"><div class=t style="grid-row:1/span 1;width:20px;"></div><div class=t style="grid-row:1/span 2;width:20px;"></div><div class=t style="grid-row:2/span 1;width:20px;break-before:column"><div class=t style="height:20px"></div><div class=t style="height:20px;break-before:column"></div></div><div class=t style="grid-row:2/span 1;width:20px;"></div><div class=t style="grid-row:3/span 1;width:20px;"></div></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,40 | 0,0,20,40 | 20,0,20,80 | 140,0,20,100 240,0,20,20 | 140,0,20,20 | 240,0,20,20 | 160,0,20,100 260,0,20,20 | 260,20,20,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid;grid-auto-flow:column;justify-content:start;grid-template-rows:40px auto 20px;;width:100px"><div class=t style="grid-row:1/span 1;width:20px;"></div><div class=t style="grid-row:1/span 2;width:20px;"></div><div class=t style="grid-row:2/span 1;width:20px;"><div class=t style="height:20px"></div><div class=t style="height:20px;break-before:column"></div></div><div class=t style="grid-row:2/span 1;width:20px;"></div><div class=t style="grid-row:2/span 2;width:20px;"></div></div></div>',
      '0,0,100,100 100,0,100,40 | 0,0,20,40 | 20,0,20,100 120,0,20,20 | 40,40,20,60 140,0,20,20 | 40,40,20,20 | 140,0,20,20 | 60,40,20,60 160,0,20,20 | 80,40,20,60 180,0,20,40',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid;grid-auto-flow:column;justify-content:start;grid-template-rows:60px 60px;;width:100px"><div class=t style="grid-row:1/span 2;width:40px;"></div><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:40px;break-before:column"></div></div></div>',
      '0,0,100,100 100,0,100,60 | 0,0,40,100 100,0,40,20 | 40,0,40,60 | 140,0,40,60',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid;grid-auto-flow:column;justify-content:start;grid-template-rows:60px 60px 20px;;width:100px"><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:40px;height:60px;contain:size"></div><div class=t style="grid-row:3/span 1;width:80px;"></div></div></div>',
      '0,0,100,100 100,0,100,80 | 0,0,40,60 | 40,0,40,60 | 140,0,40,60 | 180,0,40,60 | 180,60,80,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid;grid-auto-flow:column;justify-content:start;grid-template-rows:60px 60px 20px;row-gap:10px;width:100px"><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:40px;"><div class=t style="height:20px"></div><div class=t style="height:20px;break-before:column"></div></div><div class=t style="grid-row:2/span 1;width:40px;"></div><div class=t style="grid-row:3/span 1;width:80px;"></div></div></div>',
      '0,0,100,100 100,0,100,60 | 0,0,40,60 | 40,0,40,60 | 40,70,40,30 140,0,40,30 | 40,70,40,20 | 140,0,40,20 | 80,70,40,30 180,0,40,30 | 180,40,80,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid-lanes;grid-template-rows:60px 60px 20px;row-gap:10px;width:100px"><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:40px;"><div class=t style="height:20px"></div><div class=t style="height:20px;break-before:column"></div></div><div class=t style="grid-row:2/span 1;width:40px;"></div><div class=t style="grid-row:3/span 1;width:80px;"></div></div></div>',
      '0,0,100,100 100,0,100,60 | 0,0,40,60 | 40,0,40,60 | 0,70,40,30 100,0,40,30 | 0,70,40,20 | 100,0,40,20 | 40,70,40,30 140,0,40,30 | 100,40,80,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid;grid-auto-flow:column;justify-content:start;grid-template-rows:60px 60px 20px;;width:100px"><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:40px;break-inside:avoid"><div class=t style="height:20px"></div><div class=t style="height:20px;"></div></div><div class=t style="grid-row:2/span 1;width:40px;"></div><div class=t style="grid-row:3/span 1;width:80px;"></div></div></div>',
      '0,0,100,100 100,0,100,80 | 0,0,40,60 | 40,0,40,60 | 140,0,40,60 | 140,0,40,20 | 140,20,40,20 | 180,0,40,60 | 180,60,80,20',
    ],
    [
      '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;height:100px"><div class=t style="display:grid;grid-auto-flow:column;justify-content:start;grid-template-rows:60px 60px 20px;row-gap:5px;width:100px"><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:1/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:40px;"></div><div class=t style="grid-row:2/span 1;width:40px;"></div><div class=t style="grid-row:3/span 1;width:80px;"></div></div></div>',
      '0,0,100,100 100,0,100,50 | 0,0,40,60 | 40,0,40,60 | 40,65,40,35 140,0,40,25 | 80,65,40,35 180,0,40,25 | 180,30,80,20',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:30px"></div><div class=t style="display:grid;grid-template-rows:minmax(20px,auto) 40px 40px auto;row-gap:0px;justify-content:start"><div class=t style="grid-area:1/1/span 1;width:20px;"></div><div class=t style="grid-area:2/1/span 2;width:20px;"></div><div class=t style="grid-area:4/1/span 1;width:20px;height:130px;"></div></div><div class=t style="height:10px"></div></div>',
      '0,30,100,70 100,0,100,100 200,0,100,60 | 0,30,20,20 | 0,50,20,50 100,0,20,30 | 100,30,20,70 200,0,20,60 | 200,60,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:30px"></div><div class=t style="display:grid;grid-template-rows:40px;row-gap:0px;justify-content:start"><div class=t style="grid-area:1/1/span 1;width:20px;"></div></div><div class=t style="height:10px"></div></div>',
      '0,30,100,40 | 0,30,20,40 | 0,70,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:0px"></div><div class=t style="display:grid;grid-template-rows:auto 70px;row-gap:0px;justify-content:start"><div class=t style="grid-area:1/1/span 2;width:20px;align-self:end;"></div></div><div class=t style="height:10px"></div></div>',
      '0,0,100,70 | 0,70,20,0 | 0,70,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:0px"></div><div class=t style="display:grid;grid-template-rows:auto;row-gap:0px;justify-content:start"><div class=t style="grid-area:1/1/span 1;width:20px;"></div></div><div class=t style="height:10px"></div></div>',
      '0,0,100,0 | 0,0,20,0 | 0,0,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:0px"></div><div class=t style="display:grid;grid-template-rows:auto;row-gap:10px;justify-content:start"><div class=t style="grid-area:1/1/span 1;width:20px;"><div style="height:150px"></div></div></div><div class=t style="height:10px"></div></div>',
      '0,0,100,100 100,0,100,50 | 0,0,20,100 100,0,20,50 | 100,50,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:30px"></div><div class=t style="display:grid;grid-template-rows:minmax(20px,auto) 40px;row-gap:10px;justify-content:start"><div class=t style="grid-area:2/1/span 1;width:20px;break-before:column;"><div style="contain:size;height:20px"></div><div style="contain:size;height:40px"></div></div><div class=t style="grid-area:2/2/span 1;width:20px;"><div style="height:30px"></div></div></div><div class=t style="height:10px"></div></div>',
      '0,30,100,70 100,0,100,40 | 100,0,20,40 | 120,0,20,40 | 100,40,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:0px"></div><div class=t style="display:grid;grid-template-rows:minmax(20px,auto) minmax(20px,auto) auto auto;row-gap:0px;justify-content:start"><div class=t style="grid-area:1/1/span 2;width:20px;"><div style="height:150px"></div></div><div class=t style="grid-area:4/1/span 1;width:20px;"><div style="contain:size;height:70px"></div><div style="contain:size;height:60px"></div></div><div class=t style="grid-area:1/2/span 2;width:20px;"><div style="height:10px"></div><div style="height:10px;break-before:column"></div></div><div class=t style="grid-area:3/2/span 1;width:20px;"><div style="height:20px"></div><div style="height:20px;break-before:column"></div></div><div class=t style="grid-area:4/2/span 1;width:20px;"><div style="height:20px"></div><div style="height:10px;break-before:column"></div></div><div class=t style="grid-area:1/3/span 1;width:20px;"></div></div><div class=t style="height:10px"></div></div>',
      '0,0,100,100 100,0,100,100 200,0,100,100 300,0,100,60 | 0,0,20,100 100,0,20,50 | 200,20,20,80 300,0,20,60 | 20,0,20,100 120,0,20,50 | 120,50,20,50 220,0,20,20 | 220,20,20,80 320,0,20,60 | 40,0,20,20 | 300,60,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:30px"></div><div class=t style="display:grid;grid-template-rows:40px 70px;row-gap:10px;justify-content:start"><div class=t style="grid-area:1/1/span 2;width:20px;"></div></div><div class=t style="height:10px"></div></div>',
      '0,30,100,70 100,0,100,50 | 0,30,20,70 100,0,20,50 | 100,50,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:0px"></div><div class=t style="display:grid;grid-template-rows:auto;row-gap:0px;justify-content:start"><div class=t style="grid-area:1/1/span 1;width:20px;"><div style="height:150px"></div></div></div><div class=t style="height:10px"></div></div>',
      '0,0,100,100 100,0,100,50 | 0,0,20,100 100,0,20,50 | 100,50,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:80px"></div><div class=t style="display:grid;grid-template-rows:auto 40px;row-gap:10px;justify-content:start"><div class=t style="grid-area:1/1/span 2;width:20px;"><div style="height:10px"></div><div style="height:30px"></div><div style="height:30px"></div></div></div><div class=t style="height:10px"></div></div>',
      '0,80,100,20 100,0,100,50 | 0,80,20,20 100,0,20,50 | 100,50,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:30px"></div><div class=t style="display:grid;grid-template-rows:70px minmax(20px,auto) auto minmax(20px,auto);row-gap:0px;justify-content:start"><div class=t style="grid-area:1/1/span 3;width:20px;height:30px;"><div style="height:45px"></div><div style="height:20px"></div></div><div class=t style="grid-area:4/1/span 1;width:20px;break-before:column;break-inside:avoid;"><div style="height:20px"></div><div style="height:10px;break-before:column"></div></div><div class=t style="grid-area:1/2/span 3;width:20px;"><div style="height:30px"></div></div></div><div class=t style="height:10px"></div></div>',
      '0,30,100,70 100,0,100,100 200,0,100,100 300,0,100,10 | 0,30,20,30 | 200,0,20,100 300,0,20,10 | 20,30,20,70 120,0,20,20 | 300,10,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:0px"></div><div class=t style="display:grid;grid-template-rows:auto;row-gap:0px;justify-content:start"><div class=t style="grid-area:1/1/span 1;width:20px;height:30px;"><div style="height:10px"></div></div><div class=t style="grid-area:1/2/span 1;width:20px;"></div></div><div class=t style="height:10px"></div></div>',
      '0,0,100,30 | 0,0,20,30 | 20,0,20,30 | 0,30,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:30px"></div><div class=t style="display:grid;grid-template-rows:minmax(20px,auto);row-gap:10px;justify-content:start"><div class=t style="grid-area:1/1/span 1;width:20px;align-self:end;"><div style="height:45px"></div></div></div><div class=t style="height:10px"></div></div>',
      '0,30,100,45 | 0,30,20,45 | 0,75,100,10',
    ],
    [
      '<div style="columns:6;column-gap:0;column-fill:auto;width:600px;height:100px"><div style="height:30px"></div><div class=t style="display:grid;grid-template-rows:minmax(20px,auto);row-gap:10px;justify-content:start"></div><div class=t style="height:10px"></div></div>',
      '0,30,100,20 | 0,50,100,10',
    ],
  ],
  breaks: [
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;height:500px"><div class=t style="width:10px;height:250px;break-inside:avoid"></div><div class=t style="width:10px;height:200px;break-inside:avoid"></div><div class=t style="width:10px;height:120px;break-inside:avoid"></div><div class=t style="width:10px;height:180px;break-inside:avoid"></div><div class=t style="width:10px;height:100px;break-inside:avoid"></div></div></div>',
      '0,0,20,100 20,0,20,100 40,0,20,100 60,0,20,100 80,0,20,100 | 0,0,10,100 20,0,10,100 40,0,10,50 | 60,0,10,100 80,0,10,100 | 10,0,10,100 30,0,10,20 | 50,0,10,100 70,0,10,80 | 90,0,10,100',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="width:20px;height:50px"></div><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;height:350px"><div class=t style="width:10px;height:50px;break-before:avoid;"></div><div class=t style="width:10px;height:50px"></div><div class=t style="width:10px;height:250px"></div><div class=t style="width:10px;height:100px;break-before:column;"></div><div class=t style="width:10px;height:50px"></div></div></div>',
      '0,0,20,50 | 20,0,20,100 40,0,20,100 60,0,20,100 80,0,20,50 | 20,0,10,50 | 20,50,10,50 | 40,0,10,100 60,0,10,100 80,0,10,50 | 30,0,10,100 | 50,0,10,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="width:20px;height:50px"></div><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;height:350px"><div class=t style="width:10px;height:50px;"></div><div class=t style="width:10px;height:50px"></div><div class=t style="width:10px;height:250px"></div><div class=t style="width:10px;height:100px;break-before:column;"></div><div class=t style="width:10px;height:50px"></div></div></div>',
      '0,0,20,50 | 20,0,20,100 40,0,20,100 60,0,20,100 80,0,20,50 | 20,0,10,50 | 20,50,10,50 | 40,0,10,100 60,0,10,100 80,0,10,50 | 30,0,10,100 | 50,0,10,50',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="width:20px;height:50px"></div><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;height:350px"><div class=t style="width:10px;height:50px;"></div><div class=t style="width:10px;height:50px"></div><div class=t style="width:10px;height:250px"></div><div class=t style="width:10px;height:100px;break-before:column;margin-top:50px;"></div><div class=t style="width:10px;height:50px"></div></div></div>',
      '0,0,20,50 | 20,0,20,100 40,0,20,100 60,0,20,100 80,0,20,50 | 20,0,10,50 | 20,50,10,50 | 40,0,10,100 60,0,10,100 80,0,10,50 | 50,50,10,50 70,0,10,50 | 70,50,10,50',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;width:50px;height:200px"><div class=t style="height:100px;width:25px;break-before:column"></div><div class=t style="height:100px;width:25px;break-before:column"></div><div class=t style="height:50px;width:25px;break-before:column"></div><div class=t style="height:150px;width:25px"></div></div></div>',
      '0,0,50,100 50,0,50,100 | 0,0,25,100 | 50,0,25,100 | 25,0,25,50 | 25,50,25,50 75,0,25,100',
    ],
    [
      '<div style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="display:flex;flex-direction:column;flex-wrap:wrap;height:500px"><div class=t style="width:10px;height:50px"></div><div class=t style="width:10px;height:450px"></div><div class=t style="width:10px;height:50px;margin-top:100px;break-before:column"></div><div class=t style="width:10px;height:200px;margin-top:50px"></div></div></div>',
      '0,0,20,100 20,0,20,100 40,0,20,100 60,0,20,100 80,0,20,100 | 0,0,10,50 | 0,50,10,50 20,0,10,100 40,0,10,100 60,0,10,100 80,0,10,100 | 50,0,10,50 | 70,0,10,100 90,0,10,100',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="display:flex;flex-wrap:wrap;height:150px;align-content:space-between"><div class=t style="height:25px;width:50px"></div><div class=t style="height:10px;width:25px;align-self:center"></div><div class=t style="height:25px;width:25px;break-before:column"></div><div class=t style="height:50px;width:50px"></div></div></div>',
      '0,0,50,100 50,0,50,50 | 0,0,50,25 | 50,8,25,10 | 75,0,25,25 | 50,50,50,50',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="display:flex"><div class=t style="width:25px;height:200px"></div><div class=t style="width:25px;height:210px;margin-top:-10px;break-before:column"></div></div></div>',
      '0,0,50,100 50,0,50,100 | 0,0,25,100 50,0,25,100 | 25,-10,25,110 75,0,25,100',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="height:50px"></div><div class=t style="height:50px"></div><div class=t style="display:flex;flex-wrap:wrap;"><div class=t style="width:50px"><div class=t style="height:25px;break-before:avoid"></div></div><div class=t style="width:50px;height:25px"></div></div></div>',
      '0,0,50,50 | 50,0,50,50 | 50,50,50,50 | 50,50,50,25 | 50,50,50,25 | 50,75,50,25',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="height:50px"></div><div class=t style="display:flex;flex-wrap:wrap;"><div class=t style="width:50px;height:25px"></div><div class=t style="width:50px;height:25px"></div><div class=t style="width:50px"><div class=t style="height:75px;contain:size;break-before:avoid"></div></div></div></div>',
      '0,0,50,50 | 0,50,50,50 50,0,50,100 | 0,50,50,25 | 50,0,50,25 | 50,25,50,75 | 50,25,50,75',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="height:50px"></div><div class=t style="display:flex;flex-wrap:wrap;"><div class=t style="width:50px;height:25px"></div><div class=t style="width:50px"><div class=t style="height:25px;break-after:avoid"></div></div><div class=t style="width:50px;height:75px;contain:size"></div></div></div>',
      '0,0,50,50 | 0,50,50,50 50,0,50,100 | 0,50,50,25 | 50,0,50,25 | 50,0,50,25 | 50,25,50,75',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="height:50px"></div><div class=t style="height:50px"></div><div class=t style="display:grid;"><div class=t style="width:50px"><div class=t style="height:25px;break-before:avoid"></div></div><div class=t style="width:50px;height:25px"></div></div></div>',
      '0,0,50,50 | 50,0,50,50 | 50,50,50,50 | 50,50,50,25 | 50,50,50,25 | 50,75,50,25',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;height:150px"><div class=t style="display:grid"><div class=t style="height:100px"></div><div class=t style=""><div class=t style="contain:size;height:40px"></div></div><div class=t style=""><div class=t style="display:table;width:100%"><div class=t style="break-before:avoid;contain:size;height:60px"></div></div></div></div></div>',
      '0,0,50,150 50,0,50,100 | 0,0,50,100 | 50,0,50,40 | 50,0,50,40 | 50,40,50,60 | 50,40,50,60 | 50,40,50,60',
    ],
    [
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="display:grid;orphans:2;widows:2;line-height:0;grid-template-columns:0% 100%"><div class=t style="height:70px;grid-column:1/span 2"></div><div class=t style="break-before:avoid"></div><div class=t style=""><span class=t style="display:inline-block;height:30px;width:50px"></span><span class=t style="display:inline-block;height:70px;width:50px"></span></div></div></div>',
      '0,0,50,100 50,0,50,70 | 0,0,50,70 | 0,70,0,30 50,0,0,70 | 0,70,50,30 50,0,50,70 | 0,70,50,30 | 50,0,50,70',
    ],
    [
      '<div class=t style="width:100px;columns:2;column-gap:0"><div class=t style="display:flex;flex-wrap:wrap;"><div class=t style="width:50px;height:25px"></div><div class=t style="width:50px;height:50px"></div><div class=t style="height:5px;width:25px"></div><div class=t style="height:25px;width:25px;break-before:avoid"></div><div class=t style="width:50px;height:50px"></div></div></div>',
      '0,0,100,100 | 0,0,50,100 50,0,50,50 | 0,0,50,25 | 0,25,50,50 | 0,75,25,5 | 25,75,25,25 | 50,0,50,50',
    ],
    [
      '<div class=t style="width:100px;columns:2;column-gap:0"><div class=t style="display:flex;flex-wrap:wrap;"><div class=t style="width:50px;height:25px"></div><div class=t style="width:50px;height:50px"></div><div class=t style="height:5px;width:25px"></div><div class=t style="height:50px;width:25px;break-before:avoid"></div><div class=t style="width:50px;height:50px"></div></div></div>',
      '0,0,100,88 | 0,0,50,88 50,0,50,88 | 0,0,50,25 | 0,25,50,50 | 0,75,25,5 | 25,75,25,13 75,0,25,38 | 50,38,50,50',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:350px;height:47px"><div class=t style="display:flex;width:110px;height:110px;"><div class=t style="width:50px"><div style="height:18px"></div></div><div class=t style="width:50px"><div style="height:18px"></div></div></div></div>',
      '0,0,110,47 120,0,110,47 240,0,110,16 | 0,0,50,47 120,0,50,47 240,0,50,16 | 50,0,50,47 170,0,50,47 290,0,50,16',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:350px;height:47px"><div class=t style="display:flex;width:110px;height:110px;flex-wrap:wrap;"><div class=t style="width:50px"><div style="height:18px"></div></div><div class=t style="width:50px"><div style="height:18px"></div></div></div></div>',
      '0,0,110,47 120,0,110,47 240,0,110,16 | 0,0,50,47 120,0,50,47 240,0,50,16 | 50,0,50,47 170,0,50,47 290,0,50,16',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:350px;height:47px"><div class=t style="display:flex;width:110px;height:110px;align-items:flex-start;"><div class=t style="width:50px"><div style="height:18px"></div></div><div class=t style="width:50px"><div style="height:18px"></div></div></div></div>',
      '0,0,110,47 120,0,110,47 240,0,110,16 | 0,0,50,18 | 50,0,50,18',
    ],
    [
      '<div style="columns:3;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="display:grid;grid-template-rows:repeat(4,50px);row-gap:20px"><div class=t style=""></div><div class=t style=""></div><div class=t style=""></div><div class=t style=""></div></div></div>',
      '0,0,33,100 33,0,33,100 67,0,33,50 | 0,0,33,50 | 0,70,33,30 33,0,33,20 | 33,40,33,50 | 67,0,33,50',
    ],
    [
      '<div style="columns:3;column-gap:0;column-fill:auto;width:100px;height:100px;"><div class=t style="height:90px"></div><div class=t style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:80px 80px;padding-top:20px"><div class=t style=""></div><div class=t style=""></div><div class=t style=""></div><div class=t style=""></div></div></div>',
      '0,0,33,90 | 0,90,33,10 33,0,33,100 67,0,33,70 | 33,10,17,80 | 50,10,17,80 | 33,90,17,10 67,0,17,70 | 50,90,17,10 83,0,17,70',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:350px;height:47px"><div class=t style="display:flex;flex-wrap:wrap;column-gap:10px;width:110px;height:110px"><div class=t style="width:50px;background:red"><div style="height:18px"></div></div><div class=t style="width:50px;background:red"><div style="height:18px"></div></div><div class=t style="width:50px;background:red"><div style="height:18px"></div></div><div class=t style="width:50px;background:red"><div style="height:18px"></div></div></div></div>',
      '0,0,110,47 120,0,110,47 240,0,110,16 | 0,0,50,47 120,0,50,8 | 60,0,50,47 180,0,50,8 | 120,8,50,39 240,0,50,16 | 180,8,50,39 300,0,50,16',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:350px;height:47px"><div class=t style="display:flex;flex-wrap:wrap;column-gap:10px;width:110px;height:110px"><div class=t style="width:50px">aa</div><div class=t style="width:50px">aa</div><div class=t style="width:50px">aa</div><div class=t style="width:50px">aa</div></div></div>',
      '0,0,110,47 120,0,110,47 240,0,110,16 | 0,0,50,47 120,0,50,8 | 60,0,50,47 180,0,50,8 | 120,8,50,39 240,0,50,16 | 180,8,50,39 300,0,50,16',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:balance;width:350px;height:47px"><div class=t style="display:flex;flex-wrap:wrap;column-gap:10px;width:110px;height:110px"><div class=t style="width:50px;background:red"><div style="height:18px"></div></div><div class=t style="width:50px;background:red"><div style="height:18px"></div></div><div class=t style="width:50px;background:red"><div style="height:18px"></div></div><div class=t style="width:50px;background:red"><div style="height:18px"></div></div></div></div>',
      '0,0,110,37 120,0,110,37 240,0,110,37 | 0,0,50,37 120,0,50,18 | 60,0,50,37 180,0,50,18 | 120,18,50,18 240,0,50,37 | 180,18,50,18 300,0,50,37',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:balance;width:350px;height:47px"><div class=t style="display:flex;flex-wrap:wrap;column-gap:10px;width:110px;height:110px"><div class=t style="width:50px">aa</div><div class=t style="width:50px">aa</div><div class=t style="width:50px">aa</div><div class=t style="width:50px">aa</div></div></div>',
      '0,0,110,37 120,0,110,37 240,0,110,37 | 0,0,50,37 120,0,50,18 | 60,0,50,37 180,0,50,18 | 120,18,50,18 240,0,50,37 | 180,18,50,18 300,0,50,37',
    ],
  ],
  legends: [
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><fieldset class=t style="margin:0;padding:0px;min-width:0;border:0px solid;height:130px;"><legend class=t style="padding:0;width:40px;height:10px;"></legend><div class=t style="height:30px"></div><div class=t style="height:30px"></div><div class=t style="height:30px"></div></fieldset></div>',
      '0,0,100,100 110,0,100,30 | 0,0,40,10 | 0,10,100,30 | 0,40,100,30 | 0,70,100,30',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><fieldset class=t style="margin:0;padding:5px;min-width:0;border:10px solid;"><legend class=t style="padding:0;width:40px;height:10px;"></legend></fieldset></div>',
      '0,0,100,30 | 15,0,40,10',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><fieldset class=t style="margin:0;padding:0px;min-width:0;border:30px solid;"><legend class=t style="padding:0;width:40px;height:10px;"></legend><div class=t style="height:150px"></div></fieldset></div>',
      '0,0,100,100 110,0,100,80 220,0,100,30 | 30,10,40,10 | 30,30,40,70 140,0,40,80',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><fieldset class=t style="margin:0;padding:0px;min-width:0;border:0px solid;display:grid;"><legend class=t style="padding:0;width:40px;height:50px;"></legend><div class=t style="height:30px"></div><div class=t style="height:30px"></div><div class=t style="height:30px"></div></fieldset></div>',
      '0,0,100,100 110,0,100,40 | 0,0,40,50 | 0,50,100,30 | 0,80,100,20 110,0,100,10 | 110,10,100,30',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><fieldset class=t style="margin:0;padding:0px;min-width:0;border:30px solid;"><legend class=t style="padding:0;width:40px;height:50px;"></legend></fieldset></div>',
      '0,0,100,80 | 30,0,40,50',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><fieldset class=t style="margin:0;padding:5px;min-width:0;border:10px solid;height:130px;"><legend class=t style="padding:0;width:40px;height:120px;"></legend><div class=t style="height:30px"></div><div class=t style="height:30px"></div><div class=t style="height:30px"></div></fieldset></div>',
      '0,0,100,120 110,0,100,40 | 15,0,40,120 | 125,5,70,30 | 125,35,70,30 | 125,65,70,30',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:40px"></div><fieldset class=t style="margin:0;padding:5px;min-width:0;border:10px solid;"><legend class=t style="padding:0;width:40px;height:10px;"></legend></fieldset></div>',
      '0,0,100,40 | 0,40,100,30 | 15,40,40,10',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:40px"></div><fieldset class=t style="margin:0;padding:0px;min-width:0;border:30px solid;"><legend class=t style="padding:0;width:40px;height:10px;"></legend><div class=t style="height:150px"></div></fieldset></div>',
      '0,0,100,40 | 0,40,100,60 110,0,100,100 220,0,100,50 | 30,50,40,10 | 30,70,40,30 140,0,40,100 250,0,40,20',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:40px"></div><fieldset class=t style="margin:0;padding:0px;min-width:0;border:30px solid;"><legend class=t style="padding:0;width:40px;height:50px;"></legend></fieldset></div>',
      '0,0,100,40 | 110,0,100,80 | 140,0,40,50',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:80px"></div><fieldset class=t style="margin:0;padding:0px;min-width:0;border:0px solid;height:130px;"><legend class=t style="padding:0;width:40px;height:10px;"></legend><div class=t style="height:30px"></div><div class=t style="height:30px"></div><div class=t style="height:30px"></div></fieldset></div>',
      '0,0,100,80 | 0,80,100,20 110,0,100,100 220,0,100,10 | 0,80,40,10 | 0,90,100,10 110,0,100,20 | 110,20,100,30 | 110,50,100,30',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:80px"></div><fieldset class=t style="margin:0;padding:5px;min-width:0;border:10px solid;"><legend class=t style="padding:0;width:40px;height:10px;"></legend></fieldset></div>',
      '0,0,100,80 | 110,0,100,30 | 125,0,40,10',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:80px"></div><fieldset class=t style="margin:0;padding:0px;min-width:0;border:30px solid;"><legend class=t style="padding:0;width:40px;height:10px;"></legend><div class=t style="height:150px"></div></fieldset></div>',
      '0,0,100,80 | 110,0,100,100 220,0,100,80 330,0,100,30 | 140,10,40,10 | 140,30,40,70 250,0,40,80',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:80px"></div><fieldset class=t style="margin:0;padding:0px;min-width:0;border:0px solid;display:grid;"><legend class=t style="padding:0;width:40px;height:50px;"></legend><div class=t style="height:30px"></div><div class=t style="height:30px"></div><div class=t style="height:30px"></div></fieldset></div>',
      '0,0,100,80 | 110,0,100,100 220,0,100,40 | 110,0,40,50 | 110,50,100,30 | 110,80,100,20 220,0,100,10 | 220,10,100,30',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:80px"></div><fieldset class=t style="margin:0;padding:0px;min-width:0;border:30px solid;"><legend class=t style="padding:0;width:40px;height:50px;"></legend></fieldset></div>',
      '0,0,100,80 | 110,0,100,80 | 140,0,40,50',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px"><div class=t style="height:80px"></div><fieldset class=t style="margin:0;padding:5px;min-width:0;border:10px solid;height:130px;"><legend class=t style="padding:0;width:40px;height:120px;"></legend><div class=t style="height:30px"></div><div class=t style="height:30px"></div><div class=t style="height:30px"></div></fieldset></div>',
      '0,0,100,80 | 110,0,100,120 220,0,100,40 | 125,0,40,120 | 235,5,70,30 | 235,35,70,30 | 235,65,70,30',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:40px"><div class=t style="width:60px;height:10px;border:60px solid"></div></div>',
      '0,0,180,60 110,0,180,10 220,0,180,60',
    ],
    [
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:40px"><div class=t style="width:60px;height:10px;border:60px solid;border-top:0"><div class=t style="height:4px"></div></div></div>',
      '0,0,180,10 110,0,180,60 | 60,0,60,4',
    ],
  ],
  hanging: [
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:table;border-spacing:0;width:100%;"><div class=t style="display:table-cell;vertical-align:top;width:50%"></div><div class=t style="display:table-cell;vertical-align:top;width:50%"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,100 | 0,0,50,100 110,0,50,100 | 50,0,50,130 160,0,50,100 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:table;border-spacing:0;width:100%;"><div class=t style="display:table-cell;vertical-align:top;width:50%"><div class=t style="height:150px"></div></div><div class=t style="display:table-cell;vertical-align:top;width:50%"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,100 | 0,0,50,100 110,0,50,100 | 0,0,50,100 110,0,50,50 | 50,0,50,130 160,0,50,100 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:table;border-spacing:0;width:100%;height:200px;"><div class=t style="display:table-cell;vertical-align:top;width:50%"><div class=t style="height:40px"></div></div><div class=t style="display:table-cell;vertical-align:top;width:50%"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,100 | 0,0,50,100 110,0,50,100 | 0,0,50,40 | 50,0,50,130 160,0,50,100 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:table;border-spacing:0;width:100%;height:130px;"><div class=t style="display:table-cell;vertical-align:top;width:50%"></div><div class=t style="display:table-cell;vertical-align:top;width:50%"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,100 | 0,0,50,100 110,0,50,100 | 50,0,50,130 160,0,50,100 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:table;border-spacing:0;width:100%;height:130px;"><div class=t style="display:table-cell;vertical-align:top;width:50%"><div class=t style="height:150px"></div></div><div class=t style="display:table-cell;vertical-align:top;width:50%"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,100 | 0,0,50,100 110,0,50,100 | 0,0,50,100 110,0,50,50 | 50,0,50,130 160,0,50,100 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:flex;grid-template-columns:1fr 1fr;"><div class=t style="flex:1"><div class=t style="height:40px"></div></div><div class=t style="flex:1"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,100 | 0,0,50,100 110,0,50,100 | 0,0,50,40 | 50,0,50,130 160,0,50,100 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:flex;grid-template-columns:1fr 1fr;height:200px;"><div class=t style="flex:1"></div><div class=t style="flex:1"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,70 | 0,0,50,100 110,0,50,70 | 50,0,50,130 160,0,50,70 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:flex;grid-template-columns:1fr 1fr;height:200px;"><div class=t style="flex:1"><div class=t style="height:150px"></div></div><div class=t style="flex:1"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,70 | 0,0,50,100 110,0,50,70 | 0,0,50,100 110,0,50,50 | 50,0,50,130 160,0,50,70 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:grid;grid-template-columns:1fr 1fr;"><div class=t style="flex:1"><div class=t style="height:150px"></div></div><div class=t style="flex:1"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div></div>',
      '0,0,100,130 110,0,100,100 | 0,0,50,100 110,0,50,100 | 0,0,50,100 110,0,50,50 | 50,0,50,130 160,0,50,100 | 50,0,50,130 | 160,0,50,100',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="display:grid;grid-template-columns:1fr 1fr;height:200px;"><div class=t style="flex:1"><div class=t style="height:150px"></div></div><div class=t style="flex:1"><div class=t style="contain:size;height:130px"></div></div></div></div>',
      '0,0,100,130 110,0,100,70 | 0,0,50,100 110,0,50,70 | 0,0,50,100 110,0,50,50 | 50,0,50,130 160,0,50,70 | 50,0,50,130',
    ],
    [
      '<div style="columns:3;column-gap:10px;column-fill:auto;width:320px;height:100px"><div class=t style="height:200px;"><div class=t style="contain:size;height:130px"></div><div class=t style="height:100px"></div></div></div>',
      '0,0,100,130 110,0,100,70 | 0,0,100,130 | 110,0,100,100',
    ],
  ],
  columns: [
    [
      '<div class=t style="width:min-content"><div class=t style="columns:3;column-gap:25px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,200,20 | 0,0,200,20 | 0,0,50,20 | 75,0,50,20 | 150,0,50,20',
    ],
    [
      '<div class=t style="display:grid-lanes;width:10px"><div class=t style="columns:3;column-gap:25px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,10,20 | 0,0,200,20 | 0,0,50,20 | 75,0,50,20 | 150,0,50,20',
    ],
    [
      '<div class=t style="display:grid;width:10px"><div class=t style="columns:3;column-gap:25px"><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div></div></div>',
      '0,0,10,27 | 0,0,200,27 | 0,0,50,20 | 0,20,50,7 75,0,50,13 | 75,13,50,13 150,0,50,7 | 150,7,50,20',
    ],
    [
      '<div class=t style="width:max-content"><div class=t style="columns:3;column-gap:25px"><div class=t style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,350,7 | 0,0,350,7 | 0,0,100,7 125,0,100,7 250,0,100,7',
    ],
    [
      '<div class=t style="display:table;width:10px"><div class=t style="columns:3;column-gap:25px"><div class=t style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,200,13 | 0,0,200,13 | 0,0,50,13 75,0,50,13 150,0,50,13',
    ],
    [
      '<div class=t style="display:flex;width:10px"><div class=t style="columns:3 40px;column-gap:25px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,10,60 | 0,0,40,60 | 0,0,50,20 | 0,20,50,20 | 0,40,50,20',
    ],
    [
      '<div style="width:100px;display:flow-root"><div class=t style="float:left"><div class=t style="columns:3 40px;column-gap:25px"><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div></div></div></div>',
      '0,0,100,40 | 0,0,100,40 | 0,0,50,20 | 50,0,50,20 | 0,20,50,20 | 50,20,50,20',
    ],
    [
      '<div class=t style="width:min-content"><div class=t style="columns:3 40px;column-gap:25px"><div class=t style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,40,40 | 0,0,40,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:grid-lanes;width:10px"><div class=t style="columns:3 40px;column-gap:25px"><div class=t style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,10,40 | 0,0,40,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:grid;width:10px"><div class=t style="columns:40px;column-gap:25px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,10,60 | 0,0,40,60 | 0,0,50,20 | 0,20,50,20 | 0,40,50,20',
    ],
    [
      '<div class=t style="width:max-content"><div class=t style="columns:40px;column-gap:25px"><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div></div></div>',
      '0,0,200,27 | 0,0,200,27 | 0,0,50,20 | 0,20,50,7 75,0,50,13 | 75,13,50,13 150,0,50,7 | 150,7,50,20',
    ],
    [
      '<div class=t style="display:table;width:10px"><div class=t style="columns:40px;column-gap:25px"><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div></div></div>',
      '0,0,40,80 | 0,0,40,80 | 0,0,50,20 | 0,20,50,20 | 0,40,50,20 | 0,60,50,20',
    ],
    [
      '<div class=t style="display:flex;width:10px"><div class=t style="columns:40px;column-gap:25px"><div class=t style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,10,40 | 0,0,40,40 | 0,0,40,40',
    ],
    [
      '<div style="width:100px;display:flow-root"><div class=t style="float:left"><div class=t style="columns:80px;column-gap:25px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div></div>',
      '0,0,80,60 | 0,0,80,60 | 0,0,50,20 | 0,20,50,20 | 0,40,50,20',
    ],
    [
      '<div class=t style="width:min-content"><div class=t style="columns:80px;column-gap:25px"><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div></div></div>',
      '0,0,50,80 | 0,0,50,80 | 0,0,50,20 | 0,20,50,20 | 0,40,50,20 | 0,60,50,20',
    ],
    [
      '<div class=t style="display:grid-lanes;width:10px"><div class=t style="columns:80px;column-gap:25px"><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div></div></div>',
      '0,0,10,80 | 0,0,50,80 | 0,0,50,20 | 0,20,50,20 | 0,40,50,20 | 0,60,50,20',
    ],
    [
      '<div class=t style="display:grid;width:10px"><div class=t style="columns:80px;column-gap:25px"><div class=t style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,10,40 | 0,0,50,40 | 0,0,50,40',
    ],
    [
      '<div class=t style="width:max-content"><div class=t style="columns:2;column-gap:10px;padding:5px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,120,40 | 0,0,120,40 | 5,5,50,20 | 5,25,50,10 65,5,50,10 | 65,15,50,20',
    ],
    [
      '<div class=t style="display:table;width:10px"><div class=t style="columns:2;column-gap:10px;padding:5px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,120,40 | 0,0,120,40 | 5,5,50,20 | 5,25,50,10 65,5,50,10 | 65,15,50,20',
    ],
    [
      '<div class=t style="display:flex;width:10px"><div class=t style="columns:2;column-gap:10px;padding:5px"><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div><div class=t style="float:left;width:50px;height:20px"></div></div></div>',
      '0,0,10,50 | 0,0,120,50 | 5,5,50,20 | 5,25,50,20 | 65,5,50,20 | 65,25,50,20',
    ],
    [
      '<div style="width:100px;display:flow-root"><div class=t style="float:left"><div class=t style="columns:2;column-gap:10px;padding:5px"><div class=t style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div></div>',
      '0,0,120,30 | 0,0,120,30 | 5,5,50,20 65,5,50,20',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="width:max-content;column-width:40px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,50,40 | 0,0,50,20 | 0,20,50,20',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="display:inline-block"><div class=t style="column-width:40px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div></div>',
      '0,0,50,40 | 0,0,50,40 | 0,0,50,20 | 0,20,50,20',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="width:min-content;column-width:40px;column-gap:20px"><div style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,40,60',
    ],
    [
      '<div style="display:grid;justify-content:start;grid-template-columns:auto;width:500px"><div class=t style="column-width:40px;column-gap:20px"><div style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,150,30',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="float:left"><div class=t style="column-width:40px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div style="column-span:all;width:20px;height:5px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div></div>',
      '0,0,50,85 | 0,0,50,85 | 0,0,50,20 | 0,20,50,20 | 0,45,50,20 | 0,65,50,20',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="display:inline-block;columns:2 40px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,120,20 | 0,0,50,20 | 70,0,50,20',
    ],
    [
      '<div style="display:flex;width:500px"><div class=t style="columns:2 40px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,120,20 | 0,0,50,20 | 70,0,50,20',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="float:left"><div class=t style="columns:2 40px;column-gap:20px"><div style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div></div>',
      '0,0,320,10 | 0,0,320,10',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="width:min-content;columns:2 40px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div style="column-span:all;width:20px;height:5px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,40,85 | 0,0,50,20 | 0,20,50,20 | 0,45,50,20 | 0,65,50,20',
    ],
    [
      '<div style="display:grid;justify-content:start;grid-template-columns:auto;width:500px"><div class=t style="columns:2 40px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div style="column-span:all;width:20px;height:5px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div>',
      '0,0,120,45 | 0,0,50,20 | 70,0,50,20 | 0,25,50,20 | 70,25,50,20',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="float:left"><div class=t style="column-width:70px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div></div>',
      '0,0,70,40 | 0,0,70,40 | 0,0,50,20 | 0,20,50,20',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="display:inline-block;column-width:70px;column-gap:20px"><div style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,150,20',
    ],
    [
      '<div style="display:flex;width:500px"><div class=t style="column-width:70px;column-gap:20px"><div style="display:flex;flex-wrap:wrap"><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div><div style="width:50px;height:20px"></div></div></div></div>',
      '0,0,150,20',
    ],
    [
      '<div style="display:flow-root;position:relative;width:500px;height:150px"><div class=t style="width:fit-content"><div class=t style="column-width:70px;column-gap:20px"><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div><div style="column-span:all;width:20px;height:5px"></div><div class=t style="width:50px;height:20px"></div><div class=t style="width:50px;height:20px"></div></div></div></div>',
      '0,0,70,85 | 0,0,70,85 | 0,0,50,20 | 0,20,50,20 | 0,45,50,20 | 0,65,50,20',
    ],
  ],
  nested: [
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:100px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:100%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div></div>',
      '0,0,100,100 | 0,0,100,100 | 0,0,100,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:100px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:50px"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,50,100 | 0,0,50,50 | 0,0,50,50 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:100px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;"><div class=t style="min-width:0;min-height:0;aspect-ratio:2;align-self:stretch;justify-self:start"></div></div></div>',
      '0,0,200,100 | 0,0,200,100 | 0,0,200,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:100px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:50%"><div class=t style="min-width:0;min-height:0;aspect-ratio:2;align-self:stretch;justify-self:start"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,100,100 | 0,0,100,50 | 0,0,100,50 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:100px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;height:50px"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div></div>',
      '0,0,50,100 | 0,0,50,50 | 0,0,50,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:100px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,200,100 | 0,0,200,100 | 0,0,200,100 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:60px;grid-template-rows:60px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:100%"><div class=t style="min-width:0;min-height:0;aspect-ratio:2;align-self:stretch;justify-self:start"></div></div></div>',
      '0,0,120,60 | 0,0,120,60 | 0,0,120,60',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:60px;grid-template-rows:60px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:50px"><div class=t style="min-width:0;min-height:0;aspect-ratio:2;align-self:stretch;justify-self:start"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,100,60 | 0,0,100,50 | 0,0,100,50 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:60px;grid-template-rows:60px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,120,60 | 0,0,120,60 | 0,0,120,60',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:60px;grid-template-rows:60px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:50%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,60,60 | 0,0,60,30 | 0,0,60,30 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:60px;grid-template-rows:60px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;height:50px"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,100,60 | 0,0,100,50 | 0,0,100,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;height:60px;grid-template-rows:60px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;height:50%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,30,60 | 0,0,30,30 | 0,0,30,30 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;grid-template-rows:80px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:100%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,160,80 | 0,0,160,80 | 0,0,160,80',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;grid-template-rows:80px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:50px"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,100,80 | 0,0,100,50 | 0,0,100,50 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;grid-template-rows:80px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:50%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div></div>',
      '0,0,40,80 | 0,0,40,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;grid-template-rows:80px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;height:100%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,80,80 | 0,0,80,80 | 0,0,80,80 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;grid-template-rows:80px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div></div>',
      '0,0,80,80 | 0,0,80,80 | 0,0,80,80',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;grid-template-rows:80px"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;height:50%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,80,80 | 0,0,80,40 | 0,0,80,40 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:50px"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div></div>',
      '0,0,50,50 | 0,0,50,50 | 0,0,50,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,30,30 | 0,0,30,30 | 0,0,30,30 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;;height:50%"><div class=t style="min-width:0;min-height:0;aspect-ratio:2;align-self:stretch;justify-self:start"></div></div></div>',
      '0,0,0,0 | 0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;height:100%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,0,0 | 0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:1;justify-self:start"></div></div><div class=t style="grid-row:1;grid-column:1;width:20px;height:30px"></div></div>',
      '0,0,30,30 | 0,0,30,30 | 0,0,30,30 | 0,0,20,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:max-content;"><div class=t style="display:grid;grid-template-columns:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;height:50%"><div class=t style="height:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,0,0 | 0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;height:100%"><div class=t style=""></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,0,60,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;justify-content:start;height:100%"><div class=t style="height:100%"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,0,60,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;justify-content:center;height:100%"><div class=t style="height:20px"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,40,60,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;align-content:start;height:100%"><div class=t style="width:30px;height:100%"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 30,0,30,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;height:50px"><div class=t style="width:30px;justify-self:end;height:20px"></div></div></div>',
      '0,0,60,100 | 0,0,60,50 | 30,30,30,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;justify-content:start;height:50px"><div class=t style="width:30px;align-self:end"></div></div></div>',
      '0,0,60,100 | 0,0,60,50 | 0,0,30,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;align-content:start;height:50px"><div class=t style=""></div></div></div>',
      '0,0,60,100 | 0,0,60,50 | 0,0,60,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;"><div class=t style="height:100%"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,0,60,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;justify-content:start;"><div class=t style="height:20px"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,0,60,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;justify-content:center;"><div class=t style="width:30px;height:100%"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 30,50,30,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;align-content:start;"><div class=t style="width:30px;justify-self:end;height:20px"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 30,80,30,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;height:100%"><div class=t style="width:30px;align-self:end"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 30,0,30,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;justify-content:center;height:100%"><div class=t style=""></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,50,60,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;align-content:start;height:100%"><div class=t style="height:100%"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,0,60,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;height:50px"><div class=t style="height:20px"></div></div></div>',
      '0,0,60,100 | 0,0,60,50 | 0,0,60,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;justify-content:start;height:50px"><div class=t style="width:30px;height:100%"></div></div></div>',
      '0,0,60,100 | 0,0,60,50 | 0,0,30,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;justify-content:center;height:50px"><div class=t style="width:30px;justify-self:end;height:20px"></div></div></div>',
      '0,0,60,100 | 0,0,60,50 | 0,15,30,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;align-content:start;height:50px"><div class=t style="width:30px;align-self:end"></div></div></div>',
      '0,0,60,100 | 0,0,60,50 | 30,0,30,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;justify-content:start;"><div class=t style=""></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,0,60,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;justify-content:center;"><div class=t style="height:100%"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,50,60,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-columns:60px;height:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;align-content:start;"><div class=t style="height:20px"></div></div></div>',
      '0,0,60,100 | 0,0,60,100 | 0,0,60,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;;width:100%"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:1;align-self:start"></div></div></div>',
      '0,0,100,100 | 0,0,100,100 | 0,0,100,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;;"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,100,50 | 0,0,100,50 | 0,0,100,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-rows:none;grid-template-columns:subgrid;width:100%"><div class=t style="height:20px;width:100%"></div></div></div>',
      '0,0,100,20 | 0,0,100,20 | 0,0,100,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-rows:none;grid-template-columns:subgrid;"><div class=t style=""></div></div></div>',
      '0,0,100,0 | 0,0,100,0 | 0,0,100,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;grid-template-rows:none;grid-template-columns:subgrid;width:50px"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:1;align-self:start"></div></div></div>',
      '0,0,100,50 | 0,0,50,50 | 0,0,50,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;grid-template-rows:none;grid-template-columns:subgrid;width:50%"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,100,25 | 0,0,50,25 | 0,0,50,25',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:90px;grid-template-columns:90px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;;width:50px"><div class=t style="height:20px;width:100%"></div></div></div>',
      '0,0,90,20 | 0,0,50,20 | 0,0,50,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:90px;grid-template-columns:90px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;;width:50%"><div class=t style=""></div></div></div>',
      '0,0,90,0 | 0,0,45,0 | 0,0,45,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:90px;grid-template-columns:90px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-rows:none;grid-template-columns:subgrid;"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:1;align-self:start"></div></div></div>',
      '0,0,90,90 | 0,0,90,90 | 0,0,90,90',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:90px;grid-template-columns:90px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;grid-template-rows:none;grid-template-columns:subgrid;width:100%"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,90,45 | 0,0,90,45 | 0,0,90,45',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:90px;grid-template-columns:90px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;grid-template-rows:none;grid-template-columns:subgrid;"><div class=t style="height:20px;width:100%"></div></div></div>',
      '0,0,90,20 | 0,0,90,20 | 0,0,90,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:80px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;;width:100%"><div class=t style=""></div></div></div>',
      '0,0,80,0 | 0,0,80,0 | 0,0,80,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:80px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;;width:50%"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:1;align-self:start"></div></div></div>',
      '0,0,80,40 | 0,0,40,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:80px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-rows:none;grid-template-columns:subgrid;width:50px"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,80,25 | 0,0,50,25 | 0,0,50,25',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:80px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-rows:none;grid-template-columns:subgrid;width:50%"><div class=t style="height:20px;width:100%"></div></div></div>',
      '0,0,80,20 | 0,0,40,20 | 0,0,40,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:80px"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;grid-template-rows:none;grid-template-columns:subgrid;width:50px"><div class=t style=""></div></div></div>',
      '0,0,80,0 | 0,0,50,0 | 0,0,50,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;;width:100%"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:1;align-self:start"></div></div></div>',
      '0,0,0,0 | 0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;;"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,0,0 | 0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-rows:none;grid-template-columns:subgrid;width:100%"><div class=t style="height:20px;width:100%"></div></div></div>',
      '0,0,0,20 | 0,0,0,20 | 0,0,0,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-rl;grid-template-rows:none;grid-template-columns:subgrid;"><div class=t style=""></div></div></div>',
      '0,0,0,0 | 0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;grid-template-rows:none;grid-template-columns:subgrid;width:50px"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:1;align-self:start"></div></div></div>',
      '0,0,50,50 | 0,0,50,50 | 0,0,50,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;"><div class=t style="display:grid;grid-template-rows:subgrid;grid-column:1;grid-row:1;writing-mode:vertical-lr;grid-template-rows:none;grid-template-columns:subgrid;width:50%"><div class=t style="width:100%;min-width:0;min-height:0;aspect-ratio:2"></div></div></div>',
      '0,0,0,0 | 0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:horizontal-tb"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:horizontal-tb;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 24,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:horizontal-tb"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:horizontal-tb;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:horizontal-tb"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-rl;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 76,24,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:horizontal-tb"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-rl;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 76,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:horizontal-tb"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-lr;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,24,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:horizontal-tb"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-lr;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:horizontal-tb"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:sideways-lr;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,4,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:horizontal-tb"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:sideways-lr;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,76,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-rl"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:horizontal-tb;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 72,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-rl"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:horizontal-tb;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-rl"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-rl;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 76,24,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-rl"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-rl;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 76,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-rl"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-lr;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,24,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-rl"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-lr;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-lr"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:horizontal-tb;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 24,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-lr"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:horizontal-tb;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-lr"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-rl;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 76,24,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-lr"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-rl;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 76,0,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-lr"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-lr;direction:ltr"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,24,20,20',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-columns:24px 72px;grid-template-rows:24px 72px;width:96px;height:96px;writing-mode:vertical-lr"><div class=t style="display:grid;grid-template-columns:subgrid;grid-area:1/1/-1/-1;writing-mode:vertical-lr;direction:rtl"><div class=t style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
      '0,0,96,96 | 0,0,96,96 | 0,0,20,20',
    ],
  ],
  turned: [
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:1;align-self:start;line-height:0;width:100%"></div></div>',
      '0,0,100,100 | 0,0,100,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:2;align-self:start;line-height:0;min-height:0;width:40px;height:30px"></div></div>',
      '0,0,100,30 | 0,0,40,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:auto 1;align-self:start;line-height:0;"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,100,100 | 0,0,100,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="writing-mode:vertical-lr;aspect-ratio:1;align-self:start;line-height:0;min-height:0;width:40px;height:30px"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,100,30 | 0,0,40,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="writing-mode:vertical-lr;aspect-ratio:auto 1;align-self:start;line-height:0;"></div></div>',
      '0,0,100,100 | 0,0,100,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:1;align-self:start;line-height:0;min-height:0;width:40px;height:30px"></div></div>',
      '0,0,100,30 | 0,0,40,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;width:100px"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:2;align-self:start;line-height:0;"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,100,50 | 0,0,100,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:min-content;width:100px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:auto 1;align-self:start;line-height:0;min-height:0;width:40px"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,100,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:min-content;width:100px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:2;align-self:start;line-height:0;"></div></div>',
      '0,0,100,50 | 0,0,100,50',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:min-content;width:100px"><div class=t style="writing-mode:vertical-lr;aspect-ratio:auto 1;align-self:start;line-height:0;min-height:0;width:40px"></div></div>',
      '0,0,100,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:min-content;width:100px"><div class=t style="writing-mode:vertical-lr;aspect-ratio:1;align-self:start;line-height:0;"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,100,100 | 0,0,100,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:min-content;width:100px"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:2;align-self:start;line-height:0;min-height:0;width:40px"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,100,20 | 0,0,40,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:min-content;width:100px"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:1;align-self:start;line-height:0;"></div></div>',
      '0,0,100,100 | 0,0,100,100',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:60px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:2;align-self:start;line-height:0;min-height:0;width:40px"></div></div>',
      '0,0,60,20 | 0,0,40,20',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:60px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:auto 1;align-self:start;line-height:0;width:50%;padding:5px"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,60,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:60px"><div class=t style="writing-mode:vertical-lr;aspect-ratio:1;align-self:start;line-height:0;min-height:0;width:40px"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,60,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:60px"><div class=t style="writing-mode:vertical-lr;aspect-ratio:auto 1;align-self:start;line-height:0;width:50%;padding:5px"></div></div>',
      '0,0,60,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:60px"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:1;align-self:start;line-height:0;min-height:0;width:40px"></div></div>',
      '0,0,60,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content;grid-template-columns:60px"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:2;align-self:start;line-height:0;width:50%;padding:5px"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,60,25 | 0,0,40,25',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:auto"><div class=t style="writing-mode:vertical-rl;aspect-ratio:1;align-self:start;line-height:0;min-height:0;width:40px"></div></div>',
      '0,0,40,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:auto"><div class=t style="writing-mode:vertical-rl;aspect-ratio:1;align-self:start;line-height:0;"></div></div>',
      '0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:auto"><div class=t style="writing-mode:vertical-lr;aspect-ratio:auto 1;align-self:start;line-height:0;min-height:0;width:40px"></div></div>',
      '0,0,40,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:auto"><div class=t style="writing-mode:vertical-lr;aspect-ratio:auto 1;align-self:start;line-height:0;"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,30,30 | 0,0,30,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:auto"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:1;align-self:start;line-height:0;min-height:0;width:40px;height:30px"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,40,30 | 0,0,40,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:auto"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:auto 1;align-self:start;line-height:0;"></div></div>',
      '0,0,0,0 | 0,0,0,0',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content 1fr;width:80px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:1;align-self:start;line-height:0;min-height:0;width:40px;height:30px"></div></div>',
      '0,0,80,30 | 0,0,40,30',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content 1fr;width:80px"><div class=t style="writing-mode:vertical-rl;aspect-ratio:2;align-self:start;line-height:0;"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,80,40 | 0,0,80,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content 1fr;width:80px"><div class=t style="writing-mode:vertical-lr;aspect-ratio:auto 1;align-self:start;line-height:0;min-height:0;width:40px"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,80,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content 1fr;width:80px"><div class=t style="writing-mode:vertical-lr;aspect-ratio:2;align-self:start;line-height:0;"></div></div>',
      '0,0,80,40 | 0,0,80,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content 1fr;width:80px"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:auto 1;align-self:start;line-height:0;min-height:0;width:40px"></div></div>',
      '0,0,80,40 | 0,0,40,40',
    ],
    [
      '<div class=t style="display:inline-grid;vertical-align:top;grid-template-rows:max-content 1fr;width:80px"><div class=t style="writing-mode:horizontal-tb;aspect-ratio:1;align-self:start;line-height:0;"><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i><i style="display:inline-block;width:10px;height:10px"></i></div></div>',
      '0,0,80,80 | 0,0,80,80',
    ],
    [
      '<div class=t style="display:grid;width:100px;"><div class=t style="writing-mode:vertical-rl;line-height:0;height:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,30 | 0,0,100,20 | 0,20,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;"><div class=t style="writing-mode:vertical-rl;line-height:0;align-self:start;height:calc-size(min-content, size + 7px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,37 | 0,0,100,27 | 0,27,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;"><div class=t style="writing-mode:vertical-lr;line-height:0;height:fit-content(45px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,70 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;height:200px;align-content:end"><div class=t style="writing-mode:vertical-rl;line-height:0;align-self:start;height:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,200 | 0,170,100,20 | 0,190,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;height:200px;align-content:end"><div class=t style="writing-mode:vertical-rl;line-height:0;height:auto;min-height:max-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,200 | 0,130,100,60 | 0,190,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;height:200px;align-content:end"><div class=t style="writing-mode:vertical-lr;line-height:0;align-self:start;height:fit-content(45px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,200 | 0,130,100,60 | 0,190,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;height:200px;align-content:start"><div class=t style="writing-mode:vertical-rl;line-height:0;height:max-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,200 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;height:200px;align-content:start"><div class=t style="writing-mode:vertical-rl;line-height:0;align-self:start;height:auto;min-height:max-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,200 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;height:200px;align-content:start"><div class=t style="writing-mode:vertical-lr;line-height:0;height:stretch"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,200 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:min-content"><div class=t style="writing-mode:vertical-rl;line-height:0;align-self:start;height:max-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,70 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:min-content"><div class=t style="writing-mode:vertical-rl;line-height:0;height:auto;max-height:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,30 | 0,0,100,20 | 0,20,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:min-content"><div class=t style="writing-mode:vertical-lr;line-height:0;align-self:start;height:stretch"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,30 | 0,0,100,20 | 0,20,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:max-content"><div class=t style="writing-mode:vertical-rl;line-height:0;height:fit-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,70 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:max-content"><div class=t style="writing-mode:vertical-rl;line-height:0;align-self:start;height:auto;max-height:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,30 | 0,0,100,20 | 0,20,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:max-content"><div class=t style="writing-mode:vertical-lr;line-height:0;height:calc-size(min-content, size + 7px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,37 | 0,0,100,27 | 0,27,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:fit-content(50px)"><div class=t style="writing-mode:vertical-rl;line-height:0;align-self:start;height:fit-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,60 | 0,0,100,50 | 0,50,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:fit-content(50px)"><div class=t style="writing-mode:vertical-lr;line-height:0;height:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,30 | 0,0,100,20 | 0,20,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:fit-content(50px)"><div class=t style="writing-mode:vertical-lr;line-height:0;align-self:start;height:calc-size(min-content, size + 7px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,37 | 0,0,100,27 | 0,27,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:minmax(0,max-content)"><div class=t style="writing-mode:vertical-rl;line-height:0;height:fit-content(45px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,70 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:minmax(0,max-content)"><div class=t style="writing-mode:vertical-lr;line-height:0;align-self:start;height:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,30 | 0,0,100,20 | 0,20,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:minmax(0,max-content)"><div class=t style="writing-mode:vertical-lr;line-height:0;height:auto;min-height:max-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,70 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:60px"><div class=t style="writing-mode:vertical-rl;line-height:0;align-self:start;height:fit-content(45px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,70 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:60px"><div class=t style="writing-mode:vertical-lr;line-height:0;align-self:start;height:max-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,70 | 0,0,100,60 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;grid-template-rows:60px"><div class=t style="writing-mode:vertical-lr;line-height:0;align-self:start;height:auto;max-height:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,70 | 0,0,100,20 | 0,60,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;height:200px"><div class=t style="writing-mode:vertical-rl;line-height:0;align-self:start;height:calc-size(min-content, size + 7px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,200 | 0,0,100,27 | 0,109,10,10',
    ],
    [
      '<div class=t style="display:grid;width:100px;height:200px"><div class=t style="writing-mode:vertical-lr;line-height:0;height:stretch"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="height:10px;width:10px"></div></div>',
      '0,0,100,200 | 0,0,100,125 | 0,125,10,10',
    ],
    [
      '<div class=t style="display:inline-grid;height:100px;grid-template-columns:200px"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;width:fit-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,200,100 | 0,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;height:100px;grid-template-columns:200px"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,200,100 | 0,0,200,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;height:100px;grid-template-columns:auto"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;justify-self:end"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,100 | 10,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;height:100px;grid-template-columns:max-content"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;width:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,30,100 | 0,0,30,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;height:100px;align-content:start;grid-template-columns:200px"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;width:max-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,200,100 | 0,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;height:100px;align-content:start;grid-template-columns:auto"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,30,100 | 0,0,30,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;height:100px;align-content:start;grid-template-columns:max-content"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;justify-self:end"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,30,100 | 0,0,30,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:60px 30px;grid-template-columns:200px"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;justify-self:start"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,200,90 | 0,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:60px 30px;grid-template-columns:auto"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;width:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,90 | 0,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:60px 30px;grid-template-columns:max-content"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;width:fit-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,90 | 0,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:60px 30px;grid-template-columns:max-content"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;width:fit-content;align-self:start"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,90 | 0,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:min-content 20px;grid-template-columns:200px"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;justify-self:end"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,200,40 | 170,0,30,20 | 0,20,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:min-content 20px;grid-template-columns:auto"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;width:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,30,40 | 0,0,30,20 | 0,20,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:min-content 20px;grid-template-columns:max-content"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,30,40 | 0,0,30,20 | 0,20,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:1fr 1fr;height:100px;grid-template-columns:200px"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;justify-self:end"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,200,100 | 180,0,20,50 | 0,50,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:1fr 1fr;height:100px;grid-template-columns:auto"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;width:fit-content(35px)"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,100 | 0,0,20,50 | 0,50,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:1fr 1fr;height:100px;grid-template-columns:max-content"><div class=t style="grid-row:1;writing-mode:vertical-rl;line-height:0;width:fit-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,100 | 0,0,20,50 | 0,50,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;grid-template-rows:1fr 1fr;height:100px;grid-template-columns:max-content"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;justify-self:end"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,100 | 0,0,20,50 | 0,50,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;;grid-template-columns:200px"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;justify-self:start"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,200,100 | 0,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;;grid-template-columns:auto"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;width:min-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,100 | 0,0,10,60 | 0,60,20,40',
    ],
    [
      '<div class=t style="display:inline-grid;;grid-template-columns:max-content"><div class=t style="grid-row:1;writing-mode:vertical-lr;line-height:0;width:max-content"><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i><i style="display:inline-block;width:10px;height:20px;vertical-align:top"></i></div><div class=t style="grid-row:2;height:40px;width:20px"></div></div>',
      '0,0,20,100 | 0,0,10,60 | 0,60,20,40',
    ],
  ],
};
