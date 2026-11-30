// 事件看板 · 事件源配置（日历打底 + 新闻补充）
//
// 设计原则：
//   1. 日历打底 —— 重大会议/政策有明确时间表，提前排期，不依赖新闻是否被检索到。
//   2. 新闻补充 —— 技术突破、产业链爆发无固定日历，靠新闻聚类发现。
//   3. 每个事件绑定一个「题材指数」，用于取行情、成分股、估值分位。
//
// 进程轴四段（事件自身生命周期，与题材温度无关）：
//   expect  预期形成 —— 事件尚未落地，市场提前交易预期
//   land    催化落地 —— 事件正式发生（会议召开/政策发布/技术发布）
//   spread  发酵扩散 —— 落地后资金扩散，产业链多环节轮动
//   verify  兑现/证伪 —— 业绩或订单验证，或逻辑被证伪
//
// 产业链变量写法（v2）：
//   { name, what, direction, status, progress }
//   what      这个变量到底在衡量什么（一句话，给不懂产业的人看）
//   direction 怎么算好：up=越高越好 / down=越低越好 / event=看是否落地 / watch=看方向变化
//   status    当前状态：hot=已兑现且强 / warm=有进展 / cold=无进展 / pending=待接入数据
//   progress  0-100 的进度条读数，衡量「这个环节走到哪一步」；null 表示无数据
// 旧写法（纯字符串数组）仍兼容，会自动降级为「待接入」。

export const PHASES = [
  { key: "expect", label: "预期形成", short: "预期" },
  { key: "land", label: "催化落地", short: "落地" },
  { key: "spread", label: "发酵扩散", short: "发酵" },
  { key: "verify", label: "兑现/证伪", short: "兑现" }
];

export const EVENT_TYPES = {
  meeting: { label: "重大会议", color: "#4a9eff" },
  policy: { label: "政策", color: "#e8b339" },
  tech: { label: "技术突破", color: "#a97bff" },
  chain: { label: "产业链", color: "#2fbf9f" }
};

// 变量方向 → 展示文案
export const VAR_DIRECTIONS = {
  up: "越高越好",
  down: "越低越好",
  event: "看是否落地",
  watch: "看方向变化"
};

// 变量状态 → 展示文案与配色键
export const VAR_STATUS = {
  hot: { label: "已兑现", tone: "hot" },
  warm: { label: "有进展", tone: "warm" },
  cold: { label: "无进展", tone: "cold" },
  pending: { label: "待接入", tone: "pending" }
};

// 日历事件：每年固定或已公告的重大会议/政策节点。
// window 为事件影响窗口（天），用于判断当前是否处于该事件的活跃期。
export const CALENDAR_EVENTS = [
  {
    id: "ccwec-2026",
    type: "meeting",
    title: "中央经济工作会议",
    theme: "宏观政策",
    indexCode: "000300.SH",
    indexName: "沪深300",
    // 通常 12 月中旬召开，定调次年经济工作
    startDate: "2026-12-10",
    endDate: "2026-12-20",
    windowDays: 45,
    chain: [
      {
        name: "财政政策",
        variables: [
          { name: "赤字率", what: "财政赤字占 GDP 比重，直接决定政府花钱的力度", direction: "up", status: "pending", progress: null },
          { name: "专项债额度", what: "地方专项债新增规模，对应基建与项目投资的钱", direction: "up", status: "pending", progress: null },
          { name: "特别国债", what: "临时增发的国债，通常对应超常规刺激", direction: "event", status: "pending", progress: null }
        ]
      },
      {
        name: "货币政策",
        variables: [
          { name: "降准降息节奏", what: "央行放水与降成本的频率，影响全市场流动性", direction: "up", status: "pending", progress: null },
          { name: "社融增速", what: "实体从金融体系拿到的钱，是经济活力的先行指标", direction: "up", status: "pending", progress: null }
        ]
      },
      {
        name: "扩内需",
        variables: [
          { name: "消费补贴", what: "直接补贴居民消费的力度，决定可选消费弹性", direction: "up", status: "pending", progress: null },
          { name: "以旧换新", what: "家电汽车等换新政策，对应耐用品需求释放", direction: "up", status: "pending", progress: null }
        ]
      }
    ],
    watch: [
      { name: "会议通稿关键词变化", metric: "对比去年通稿新增/删除的政策表述", current: "待 12 月通稿发布" },
      { name: "赤字率是否上调", metric: "突破 3.5% 为超预期，3.0%-3.5% 为持平", current: "2025 年为 3.0%" },
      { name: "新质生产力表述", metric: "从「加快培育」升级为「主导产业」为强化信号", current: "待观察" }
    ]
  },
  {
    id: "two-sessions-2027",
    type: "meeting",
    title: "全国两会",
    theme: "宏观政策",
    indexCode: "000300.SH",
    indexName: "沪深300",
    startDate: "2027-03-03",
    endDate: "2027-03-15",
    windowDays: 40,
    chain: [
      {
        name: "GDP目标",
        variables: [
          { name: "增长目标", what: "政府工作报告设定的年度 GDP 增速目标，是全年政策力度的锚", direction: "up", status: "pending", progress: null },
          { name: "CPI目标", what: "通胀目标，过低意味着需求不足、过高意味着政策要收紧", direction: "watch", status: "pending", progress: null }
        ]
      },
      {
        name: "产业政策",
        variables: [
          { name: "新质生产力", what: "政策对新兴产业（AI、机器人、低空等）的定调强度", direction: "up", status: "pending", progress: null },
          { name: "AI+行动", what: "AI 与各行业融合的推进力度，决定应用端空间", direction: "up", status: "pending", progress: null }
        ]
      },
      {
        name: "民生",
        variables: [
          { name: "就业", what: "城镇新增就业目标，反映稳增长底线", direction: "up", status: "pending", progress: null },
          { name: "生育补贴", what: "生育支持政策力度，对应母婴与消费链", direction: "up", status: "pending", progress: null }
        ]
      }
    ],
    watch: [
      { name: "政府工作报告目标数字", metric: "GDP 目标 ≥5% 为积极，4.5% 左右为中性", current: "待 3 月公布" },
      { name: "产业政策新增表述", metric: "新增「AI+」「具身智能」等提法为强化信号", current: "待观察" },
      { name: "财政力度", metric: "赤字率 + 特别国债合计规模同比增减", current: "待公布" }
    ]
  },
  {
    id: "plenum-2026",
    type: "meeting",
    title: "四中全会",
    theme: "宏观政策",
    indexCode: "000688.SH",
    indexName: "科创50",
    startDate: "2026-10-20",
    endDate: "2026-10-23",
    windowDays: 60,
    chain: [
      {
        name: "五年规划",
        variables: [
          { name: "十五五规划建议", what: "下一个五年规划的顶层设计，决定未来五年的产业主线", direction: "event", status: "pending", progress: null },
          { name: "科技自立自强", what: "关键核心技术自主可控的政策强度，对应国产替代", direction: "up", status: "pending", progress: null }
        ]
      },
      {
        name: "改革",
        variables: [
          { name: "要素市场化", what: "土地、劳动力、资本等要素配置改革，影响长期效率", direction: "up", status: "pending", progress: null },
          { name: "统一大市场", what: "打破地方保护、畅通内循环，利好全国性龙头", direction: "up", status: "pending", progress: null }
        ]
      }
    ],
    watch: [
      { name: "十五五规划主线", metric: "明确列为「首位」的产业方向，决定未来 5 年资金主线", current: "已闭幕，待规划纲要" },
      { name: "科技与安全并重表述", metric: "「安全」词频上升代表自主可控权重提高", current: "待全文比对" }
    ]
  }
];

// 产业链/技术事件：无固定日历，靠新闻发现，但题材与产业链结构预先定义。
export const CHAIN_EVENTS = [
  {
    id: "solid-state-battery",
    type: "tech",
    title: "固态电池产业化",
    theme: "固态电池",
    indexCode: "884167.WI",
    indexName: "固态电池指数",
    startDate: "2026-06-01",
    windowDays: 180,
    chain: [
      {
        name: "上游材料",
        variables: [
          { name: "硫化锂", what: "硫化物固态电解质的核心原料，产能爬坡决定成本下降速度", direction: "down", status: "warm", progress: 45 },
          { name: "锆基材料", what: "氧化物路线的关键材料，看是否被主流厂商采用", direction: "event", status: "warm", progress: 40 },
          { name: "锂金属负极", what: "全固态电池提升能量密度的关键，看循环寿命是否过关", direction: "event", status: "cold", progress: 25 }
        ]
      },
      {
        name: "中游电芯",
        variables: [
          { name: "半固态装车量", what: "已经真正装到车上的量，是产业化最硬的验证", direction: "up", status: "warm", progress: 50 },
          { name: "全固态中试线", what: "全固态从实验室走向量产的中试产线进度", direction: "event", status: "warm", progress: 35 }
        ]
      },
      {
        name: "下游应用",
        variables: [
          { name: "车企定点", what: "车企是否正式选定供应商，代表订单确定性", direction: "event", status: "warm", progress: 45 },
          { name: "eVTOL需求", what: "低空飞行器对高能量密度电池的需求，是增量场景", direction: "up", status: "cold", progress: 20 }
        ]
      },
      {
        name: "设备",
        variables: [
          { name: "干法电极设备", what: "固态电池新工艺所需设备，设备先行是产业化的前兆", direction: "event", status: "warm", progress: 40 },
          { name: "等静压设备", what: "提升固固界面接触的关键设备，看订单落地", direction: "event", status: "cold", progress: 30 }
        ]
      }
    ],
    watch: [
      { name: "头部电池厂中试线投产", metric: "中试线年产能 ≥1GWh 为实质进展", current: "部分厂商已投产" },
      { name: "车企装车公告", metric: "定点车型数量 ≥3 款/年为放量前兆", current: "已有 2 家定点" },
      { name: "能量密度突破", metric: "单体 ≥400Wh/kg 为全固态门槛", current: "半固态约 360Wh/kg" }
    ]
  },
  {
    id: "fusion",
    type: "tech",
    title: "可控核聚变",
    theme: "可控核聚变",
    indexCode: "884175.WI",
    indexName: "可控核聚变指数",
    startDate: "2026-03-01",
    windowDays: 240,
    chain: [
      {
        name: "超导材料",
        variables: [
          { name: "高温超导带材", what: "强磁场约束等离子体的基础材料，是聚变降本的核心", direction: "up", status: "warm", progress: 50 },
          { name: "REBCO", what: "第二代高温超导带材，看产能与良率提升", direction: "up", status: "warm", progress: 45 }
        ]
      },
      {
        name: "磁体系统",
        variables: [
          { name: "托卡马克磁体", what: "主流聚变路线的核心部件，看磁场强度突破", direction: "event", status: "warm", progress: 40 },
          { name: "仿星器", what: "另一条技术路线，看是否有装置落地", direction: "event", status: "cold", progress: 20 }
        ]
      },
      {
        name: "真空与包层",
        variables: [
          { name: "第一壁材料", what: "直接承受等离子体轰击的材料，决定装置寿命", direction: "event", status: "cold", progress: 25 },
          { name: "氚增殖", what: "聚变燃料自持的关键，看增殖比是否达标", direction: "up", status: "cold", progress: 15 }
        ]
      },
      {
        name: "电源与控制",
        variables: [
          { name: "脉冲电源", what: "驱动磁体的瞬时大功率电源，看国产化进度", direction: "event", status: "warm", progress: 35 },
          { name: "等离子体控制", what: "维持稳定运行的控制能力，看放电时长纪录", direction: "up", status: "warm", progress: 40 }
        ]
      }
    ],
    watch: [
      { name: "BEST装置进展", metric: "Q 值 >1 且持续放电 ≥1000 秒为里程碑", current: "实验中" },
      { name: "商业聚变融资", metric: "单笔融资 ≥10 亿元代表资本认可", current: "年内 2 笔" },
      { name: "超导带材订单", metric: "年度订单量同比增速 ≥50% 为放量", current: "同比 +35%" }
    ]
  },
  {
    id: "ai-compute",
    type: "chain",
    title: "AI 算力产业链",
    theme: "AI算力",
    indexCode: "884201.WI",
    indexName: "人工智能指数",
    startDate: "2026-01-01",
    windowDays: 365,
    chain: [
      {
        name: "算力芯片",
        variables: [
          { name: "国产GPU出货", what: "国产算力芯片实际出货量，是国产替代最直接的证据", direction: "up", status: "hot", progress: 70 },
          { name: "HBM供给", what: "高带宽内存供给，是算力芯片的卡脖子环节", direction: "up", status: "warm", progress: 55 }
        ]
      },
      {
        name: "光模块",
        variables: [
          { name: "800G/1.6T出货", what: "高速光模块出货量，直接对应海外大厂资本开支", direction: "up", status: "hot", progress: 75 },
          { name: "CPO渗透率", what: "共封装光学的新技术渗透，决定下一代技术卡位", direction: "up", status: "warm", progress: 40 }
        ]
      },
      {
        name: "液冷",
        variables: [
          { name: "冷板式渗透率", what: "当前主流的液冷方案普及程度，看数据中心改造进度", direction: "up", status: "warm", progress: 50 },
          { name: "浸没式试点", what: "更高散热效率的新方案，看是否有规模化试点", direction: "event", status: "cold", progress: 25 }
        ]
      },
      {
        name: "服务器与IDC",
        variables: [
          { name: "AI服务器出货", what: "整机出货量，是算力需求的总量指标", direction: "up", status: "hot", progress: 70 },
          { name: "智算中心开工", what: "新建智算中心数量，代表地方与运营商的投入", direction: "up", status: "warm", progress: 55 }
        ]
      }
    ],
    watch: [
      { name: "海外大厂资本开支", metric: "四巨头合计同比增速 ≥30% 支撑算力需求", current: "同比 +42%" },
      { name: "国产芯片流片", metric: "7nm 及以下量产为关键节点", current: "已量产" },
      { name: "光模块订单指引", metric: "1.6T 订单占比 ≥20% 为下一代卡位成功", current: "约 12%" }
    ]
  },
  {
    id: "anti-involution",
    type: "policy",
    title: "反内卷与供给侧",
    theme: "反内卷",
    indexCode: "000985.CSI",
    indexName: "中证全指",
    startDate: "2026-07-01",
    windowDays: 150,
    chain: [
      {
        name: "光伏",
        variables: [
          { name: "产能出清进度", what: "落后产能退出多少，决定供需何时反转", direction: "up", status: "warm", progress: 45 },
          { name: "组件价格", what: "价格企稳回升是反内卷见效的直接信号", direction: "up", status: "warm", progress: 40 }
        ]
      },
      {
        name: "锂电",
        variables: [
          { name: "碳酸锂价格", what: "锂价企稳代表供给收缩见效", direction: "up", status: "warm", progress: 45 },
          { name: "产能利用率", what: "开工率回升说明需求与供给重新匹配", direction: "up", status: "cold", progress: 35 }
        ]
      },
      {
        name: "钢铁水泥",
        variables: [
          { name: "粗钢产量", what: "产量压降是供给侧改革的核心手段", direction: "down", status: "warm", progress: 40 },
          { name: "错峰生产", what: "限产执行力度，看是否真正落地", direction: "event", status: "warm", progress: 45 }
        ]
      }
    ],
    watch: [
      { name: "行业自律公约", metric: "主要厂商签约覆盖率 ≥80% 为有效约束", current: "覆盖率约 60%" },
      { name: "落后产能退出", metric: "年内退出产能占存量 ≥10% 为实质出清", current: "约 5%" },
      { name: "价格企稳信号", metric: "主产品价格连续 2 个月环比不跌", current: "组件价格环比 +2%" }
    ]
  }
];

export const ALL_EVENTS = [...CALENDAR_EVENTS, ...CHAIN_EVENTS];

export function findEvent(id) {
  return ALL_EVENTS.find((event) => event.id === id) || null;
}
