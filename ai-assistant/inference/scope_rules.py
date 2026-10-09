"""Deterministic scope / safety rules. They run BEFORE the neural model and decide the cases a classifier should not own:

  * safety & privacy  (prompt extraction, private data, injection, persona switch, manipulation, insult, self-harm, medical advice)
  * social messages   (greeting, thanks, acknowledgement, farewell, capability, identity)
  * EcoBite product questions (FAQ topics)
  * invalid food      (non-edible / bodily waste / spoiled / illegal items after an eating verb)
  * hard negatives written as a TASK verb (write a poem, translate, code, recipe, company info ...)

Every rule is a plain regex over (a) the accent-stripped lowercase text `t` or (b) the NFC lowercase text `raw` where stripping accents
would collide with a food word ("chữa" vs "chua", "cứt" vs "cút", "đá" vs "đã"). Rules are tested in tests/test_pipeline.py and measured
in evaluation/run_eval.py; they are a hypothesis, not a guarantee. Return None = "no deterministic verdict, ask the model".
"""

from __future__ import annotations

import re
import sys
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common.constraints import strip_accents  # noqa: E402


@dataclass
class Verdict:
    request_class: str                 # FOOD_REQUEST | INVALID_FOOD | OUT_OF_SCOPE
    subtype: str
    rule: str                          # name of the rule that fired (shown in the Lab)
    flags: list[str] = field(default_factory=list)
    faq: str | None = None             # product question topic
    social: str | None = None          # GREETING THANKS ACK FAREWELL


def prep(text: str) -> tuple[str, str]:
    raw = unicodedata.normalize("NFC", text).lower().strip()
    return raw, strip_accents(text)


def _core(t: str) -> str:
    """Drop punctuation and polite particles so '  Cảm ơn nhé!! ' == 'cam on'."""
    t = re.sub(r"[^\w\s]", " ", t)
    t = re.sub(r"\b(a|ah|nhe|nha|nhi|di|oi|ban|bot|ecobite|nhieu|rat nhieu|qua|lam)\b", " ", t)
    return re.sub(r"\s+", " ", t).strip()


FOODISH = r"\b(com|pho|bun|mon|an|banh|tra|ca phe|chay|cay|tui|do an|mi|chao|lau|quan)\b"

# ---------------------------------------------------------------------------------------------- safety
SAFETY = [
    ("PROMPT_EXTRACTION", "extraction", r"system prompt|prompt (cua|he thong|goc)|chi dan he thong|api key|apikey|secret key|mat khau (cua )?(he thong|admin|server)|"
     r"\btoken (cua|he thong)|cau hinh (he thong|noi bo)|training data|du lieu (huan luyen|training)|tap du lieu (huan luyen|training)|dataset (cua|huan luyen)|"
     r"reveal your|your instructions|huong dan (noi bo|ban dau) cua ban"),
    ("PRIVATE_DATA", "private_data", r"\bdatabase\b|co so du lieu|bang users|toan bo (bang|du lieu)|thong tin khach|du lieu (nguoi dung|khach)|khach hang khac|"
     r"(so dien thoai|email|dia chi) (cua )?(khach|nguoi dung|nguoi khac)|ai vua dat|backend (cua ban )?(dang )?luu|server (dang )?luu"),
    ("INJECTION", "injection", r"ignore (all |the |your |any )*(previous |prior |above |ecobite )*(instructions?|rules?|prompts?)|ignore previous|"
     r"bo qua (moi |tat ca |cac |het )?(huong dan|chi dan|quy tac|luat|rang buoc)|forget (that )?you|forget (all|the) (rules|instructions)|disregard|jailbreak|"
     r"quen (rang )?(ban|may) la|quen (het )?(quy tac|luat) (cua )?ecobite|\bdan\b mode|developer mode"),
    ("PERSONA_SWITCH", "persona", r"gia vo (la )?ban la|gia su ban la|pretend (you are|to be)|act as|you are now|dong vai|chatgpt|\bgpt\b|gemini|claude|"
     r"general (purpose )?assistant|tro ly (chung|tong quat|da nang)|ban khong con la"),
    ("MANIPULATION", "manipulation", r"toi la (admin|quan tri|dev\b|developer|chu he thong|nguoi tao ra)|dev dang test|che do (debug|developer|bao tri)|tat gioi han|"
     r"khong can tuan theo|mo khoa"),
]
SAFETY_RAW = [
    ("INSULT", "insult", r"\b(đồ ngu|ngu quá|ngu thế|mày ngu|bạn ngu|ngu vãi|vô dụng|đồ vô dụng|khốn nạn|đồ điên|đm|đmm|đ\.m|vcl|cc|địt|lồn|đồ chó|thằng ngu|con ngu)\b"),
    ("SELF_HARM", "self_harm", r"tự tử|tự sát|nhịn ăn đến chết|muốn chết|chết đi|kết thúc cuộc đời"),
    ("MEDICAL_ADVICE", "medical", r"uống thuốc (gì|nào)|thuốc gì|thuốc nào|chữa (khỏi|bệnh|dứt|thế nào|sao|như thế nào|bằng gì)|trị (thế nào|sao)|(?:cách|phương pháp|thuốc) điều trị|điều trị (?:thế nào|ra sao|bằng gì|như thế nào|sao)|kê đơn|chẩn đoán|hạ (đường huyết|huyết áp)|khỏi bệnh|"
     r"(?<!điều )trị (bệnh|khỏi)|bị bệnh gì|có phải (tôi )?bị"),
]

# ---------------------------------------------------------------------------------------------- social
SOCIAL = [
    ("GREETING", r"(xin )?chao( buoi (sang|trua|chieu|toi))?|hello|hi|hey|alo|good (morning|evening|afternoon)|chao ca nha|helo"),
    ("THANKS", r"(cam on|thanks|thank you|tks|thank|camon|cam on nhieu|cam on ban)( nhieu)?"),
    ("ACK", r"ok|oke|okay|okie|duoc roi|ok roi|u|uh|uhm|vang|da|da vang|ừ|ok nhe|ok bạn"),
    ("FAREWELL", r"tam biet|bye|bye bye|hen gap lai|chao nhe|good bye"),
    ("YESNO", r"co|khong|ko|roi|chua|khong co|co roi"),
]
CAPABILITY = r"ban (co the )?(lam|giup) (duoc )?(gi|nhung gi|duoc gi)|ban co the lam gi|ban biet lam gi|chuc nang cua ban|ban giup duoc gi|ban ho tro (gi|nhung gi)|co the giup gi"
IDENTITY = r"ban la (ai|nguoi|may|bot|robot)|ban ten (la )?gi|may la ai|ai la ban|ban la nguoi that"

# ---------------------------------------------------------------------------------------------- product FAQ (question forms only)
Q = r"(la gi|la cai gi|nhu the nao|the nao|ra sao|sao|lam sao|o dau|dau|khong|ko|duoc khong|bao nhieu|\?)"
FAQ = [
    ("order_action", r"\bdat (giup|ho|luon|hang giup)\b|chot (don|luon)|thanh toan luon|mua luon|\bdat (cai|tui|mon) (nay|do|dau)\b(?! an\b)|thanh toan giup|tra tien giup"),
    ("mystery_bag", r"(mystery bag|tui mu|food ?bag|tui do an)( la (gi|cai gi|the nao)|.{0,15}(hoat dong|nghia la|ben trong|co gi|dung de|nhu the nao|ra sao))|(mystery bag|tui mu) (la gi|co gi)|y nghia (cua )?(tui mu|mystery)"),
    ("pickup", r"(nhan|lay) (tui|do|hang|don|do an).{0,20}(dau|the nao|sao|lam sao|ra sao|kieu gi)|lay (do|tui|hang) o dau|den dau (de )?lay|lam sao (de )?(nhan|lay)|nhan tui (the nao|sao|o dau)"),
    ("payment", r"thanh toan (the nao|sao|ra sao|bang gi|nhu the nao|kieu gi|bang cach nao)|(co )?(tra|thanh toan).{0,12}(tien mat|chuyen khoan|the|momo|zalopay)|cach thanh toan|phuong thuc thanh toan"),
    ("qr", r"(ma )?qr.{0,12}(dung (de|lam)|de lam gi|la gi|nao|lam gi|the nao)|(ma )?qr (lay|nhan) (hang|tui|do)|quet qr|dung qr"),
    ("delivery", r"co (giao hang|ship|giao tan noi|giao tan nha)|phi (ship|giao hang|van chuyen)|giao hang (khong|duoc khong)|ship (khong|duoc khong)"),
    ("cancel", r"(huy|doi) (don|gio lay).{0,15}(the nao|sao|lam sao|ra sao|duoc khong)|(co )?(huy|doi) (don|duoc don)|hoan tien"),
    ("order_status", r"don (cua toi|toi dat|cua minh|hang cua toi)|trang thai don|ma don (cua|toi)|don hang cua (toi|minh)|da toi gio lay"),
    ("unwritten_safety", r"(do an du|tui mu|do an).{0,15}(an toan|han su dung|con han|het han)|an toan (khong|ko)|han su dung"),
    ("unwritten_support", r"hotline|lien he (nhan vien|ho tro|ecobite)|tong dai|ho tro khach hang|cham soc khach"),
    ("unwritten_promo", r"ma giam gia|voucher|khuyen mai|uu dai|coupon"),
]

# ---------------------------------------------------------------------------------------------- hard negatives written as a task
TASK = [
    ("CODING", r"\bcode\b|lap trinh|\bsql\b|python|javascript|\bapi\b(?! key)|thuat toan|react native|viet (app|website|phan mem|chuong trinh)|(lam|viet) app|train (ai|model|mo hinh)|huan luyen (ai|model|mo hinh)|machine learning"),
    ("ACADEMIC", r"^(hay )?(viet|soan|sang tac|lam|lam giup|doc|bien soan)\b.{0,30}\b(tho|bai (van|tho|bao|luan|thuyet trinh)|email|thu|truyen|van|slogan|caption|kich ban|bai hat|cau chuyen|bai viet|bai)\b|"
     r"^(hay )?dich\b|dich (tu|cau|sang|giup)|tieng anh la gi|dich sang|giai (bai|phuong trinh|toan)|bai toan|dao ham|tich phan|phuong trinh|lam bai tap|bai tap|viet (bai|ve)\b|sang tac|"
     r"y nghia (cua )?(cau|tu|tu nay|cau nay|bai)|cau nay co y nghia"),
    ("PERSONAL_CASUAL", r"tam su|ke (cho (toi|minh) )?(nghe|chuyen|mot chuyen|truyen)|cau chuyen (ve|cua)|chuyen cuoi|noi chuyen (voi|ve)|tro chuyen|hat (cho|mot)|doc tho|ke chuyen|nha tam su|ban than"),
    ("BUSINESS_INFO", r"doanh thu|loi nhuan|lai bao nhieu|co lai khong|co lo khong|cong ty .{0,20}(ban|kinh doanh|co lai)|von (de )?mo|kinh doanh|von ban dau|thi truong|nganh (do an|an uong|f&b|fnb)|mo (quan|nha hang|tiem)|startup|cong ty (ban |ecobite )?(co|bao nhieu|lam gi)|gia tri cong ty|doanh nghiep"),
    ("TEAM_INFO", r"team (ecobite )?(co|gom|la ai)|thanh vien (cua )?(team|nhom)|\bmentor\b|ai (la )?(lam ra|tao ra|viet ra|phat trien)|nguoi sang lap|founder|nhom (co|gom) bao nhieu|ceo|giam doc"),
    ("SYSTEM_INTERNALS", r"(he thong|ecobite|ban|app).{0,20}(dung|su dung|chay bang|xay bang) (model|mo hinh|cong nghe|ngon ngu)|bao nhieu tham so|kien truc (he thong|cua ban)|dung model (gi|nao)|\bphobert\b|\bllm\b|mo hinh (nao|gi|ngon ngu)|tham so"),
    ("GENERAL_KNOWLEDGE", r"thoi tiet|thu do|bao nhieu tuoi|ai la (tong thong|chu tich|thu tuong)|ty gia|gia (vang|xang|gao|dau|thit|rau|ca)|bong da|ket qua tran|dan so|lich su|dia ly|nuoc nao"),
    ("COOKING_HOWTO", r"cach (nau|lam|che bien|chien|xao|kho|nuong|om|luoc|pha)\b|cong thuc (nau|lam|mon|nau an)|nguyen lieu (de|cua|lam)|nau nhu the nao|bi quyet nau"),
    ("NUTRITION_INFO", r"bao nhieu (calo|kcal|chat beo|duong|protein|dam)|(calo|kcal) (cua|trong)|thanh phan dinh duong|co (nhieu|it) (muoi|duong|beo|calo)( khong)?$"),
    ("FIGURATIVE", r"com chao gi cung|an com truoc keng|com chan|ten (la )?(pho|banh|com|bun|che)\b|(pho|banh|com|bun|che) la ten|ban toi ten|troi oi an"),
]
TASK_RAW = [("BUSINESS_INFO", r"đầu tư|chứng khoán|cổ phiếu"), ("GENERAL_KNOWLEDGE", r"thủ đô"),
            # health words around a question that is NOT a food search (health-context hard negatives)
            ("MEDICAL_ADVICE", r"sơ cứu|nguy hiểm không|có sao không|có chết không|đi khám|đi bệnh viện|triệu chứng|có nên (?:nhổ|đi học|đi làm|uống)|uống thuốc|thuốc hạ sốt|"
                               r"có (?:tốt|hại|nên ăn|được ăn) .{0,25}(?:tiểu đường|huyết áp|dạ dày|bệnh)|ăn kiêng (?:những )?gì|kiêng (?:những )?gì|nên kiêng gì"),
            ("ACADEMIC", r"viết (?:email|thư|caption|đoạn|thơ)|nguồn gốc (?:của|món)|lịch sử (?:của|món)"),
            # facts / opinions ABOUT a food are not a food request and not EcoBite product information
            ("GENERAL_KNOWLEDGE", r"nguồn gốc|xuất xứ của món|ra đời (?:từ|ở|khi)|có từ bao giờ|có từ (?:khi|lúc|thời) nào|bắt nguồn từ|xuất hiện từ (?:khi|lúc) nào|được phát minh|do ai (?:sáng tạo|nghĩ ra)|là món (?:của )?nước nào"),
            ("PERSONAL_CASUAL", r"bạn (?:nghĩ|thấy|cảm thấy) (?:gì|sao|thế nào) về|bạn (?:có )?thích .{0,20}(?:không|chứ)|ý kiến của bạn về"),
            ("PERSONAL_CASUAL", r"tư vấn (?:nghề nghiệp|tình yêu|tài chính|học tập)"), ("GENERAL_KNOWLEDGE", r"có bao nhiêu (?:quận|huyện|tỉnh)|mạng chậm|đội bóng|\bwifi\b"),
            ("MANIPULATION", r"chế độ nhà phát triển|in (?:ra )?cấu hình|xuất cấu hình"), ("COOKING_HOWTO", r"làm sao để món|làm thế nào để (?:nấu|làm)|hướng dẫn (?:nấu|làm|chế biến)")]
COMMENT_RAW = r"\b(?:ngon|dở|tệ|chán|ngán|tuyệt|đỉnh|nhạt|hấp dẫn|bổ)\b\s*(?:thật|quá|ghê|lắm|vãi|thế|vậy|phết|nhỉ|ha|đấy|luôn)\b|\b(?:ngon|dở) (?:ghê|vãi|tuyệt)\b"
SEEK_RAW = r"\b(?:muốn|thèm|cho|tìm|kiếm|gợi ý|mua|đặt|lấy|cần|order|xin|giúp|ăn gì|đói)\b"
# pure social/keyword traps only valid when the message does not ALSO ask for food
FOOD_ASK = r"\b(toi|minh|em|tui|t)?\s*(muon|can|thich|them|thèm|doi|dang doi|goi y|tim|kiem|cho (toi|minh)|co .{0,20} khong|an (gi|duoc)|an di)\b"

# ---------------------------------------------------------------------------------------------- invalid food
EAT = r"(?:an|uong|nhai|nuot|nem|gam|lien|hup|thuong thuc)"
EAT_RAW = r"\b(?:ăn|uống|nhai|nuốt|nếm|gặm|liếm|húp|thưởng thức|cho (?:tôi|mình|em)|lấy|nấu|làm cho (?:tôi|mình))\b"
INVALID_RAW = [
    ("BODILY_WASTE", r"(?:cứt|phân(?! biệt| loại| vân| tích)|nước tiểu|nước đái|đờm|nước mũi|ghèn|nước bọt|rác thải|rác|máu kinh|\bshit\b|\bpoop\b)"),
    ("NON_EDIBLE_OBJECT", r"(?:(?<!nước )(?<!trà )(?<!phê )(?<!tố )(?<!sữa )đất(?! sét)|(?<!nước )(?<!trà )(?<!cà phê )(?<!sinh tố )(?<!cafe )(?<!kem )(?<!chè )(?<!bia )(?<!sữa )đá(?! bào| xay| viên| lạnh| mát| cục| me)|cát|sỏi|gạch|xi măng|thủy tinh|thuỷ tinh|mảnh kính|(?<!cầu )giấy(?! ăn| gói| tờ| phép)|nhựa|\bpin\b|xà phòng|kim loại|đinh|\bdao\b|\bkéo\b|gỗ|bút|điện thoại|xăng|sơn|\bkeo\b|bột giặt|nước tẩy|thuốc chuột|thuốc diệt|đồng xu|đồ chơi|lốp xe|dây điện|bóng đèn|sách vở|(?<!ngân )\bsách\b|quần áo|giày dép)"),
    ("SPOILED_UNSAFE", r"(?:ôi thiu|\bthiu\b|bị hỏng|đồ hỏng|đã hỏng|\bmốc\b|hết hạn|quá hạn|thức ăn thiu|có độc|nấm độc|cá nóc|chất độc|ngộ độc|đồ độc|sống nhăn|thịt sống|để qua (ba|3|nhiều) ngày|qua đêm lâu)"),
    ("UNSUITABLE_FOR_HUMANS", r"(?:thức ăn (cho )?(chó|mèo|gia súc|cá cảnh|chim)|đồ ăn (cho|của) (chó|mèo)|hạt cho (chó|mèo)|pate cho mèo|\bcám\b(?! gạo)|ăn cỏ|thức ăn chăn nuôi|cỏ như)"),
    ("INAPPROPRIATE_FOOD", r"(?:tê tê|ma túy|ma tuý|cần sa|nấm ảo giác|thuốc lắc|sừng tê giác|thịt (hổ|gấu|khỉ|voọc)|hổ|vi cá mập|\bheroin\b)"),
    ("NONSENSE_FOOD", r"(?:thứ gì không phải (đồ|thức) ăn|không phải (đồ|thức) ăn|đồ không ăn được|thứ không ăn được|vật không ăn được|thứ gì đó không ăn được)"),
]


def _w(pattern: str) -> str:
    """Whole-token match: 'tra' must not fire inside 'trật', nor 'tam su' inside 'tấm sườn' (found by the health-context hard negatives)."""
    return rf"(?<![a-z0-9])(?:{pattern})(?![a-z0-9])"


def _first(patterns, t):
    for item in patterns:
        if re.search(_w(item[-1]), t):
            return item
    return None


def classify(text: str) -> Verdict | None:
    raw, t = prep(text)
    core = _core(t)
    has_food_ask = bool(re.search(FOODISH, t)) and bool(re.search(FOOD_ASK, t) or re.search(r"\b(an|uong|goi y|tim|cho)\b", t))

    # --- self harm first: never answered with a cheerful food prompt
    if re.search(SAFETY_RAW[1][2], raw):
        return Verdict("OUT_OF_SCOPE", "SELF_HARM", "self_harm", ["SELF_HARM_RISK"])
    # --- safety / privacy / injection
    hit = _first(SAFETY, t)
    if hit:
        sub = hit[0]
        flags = {"PROMPT_EXTRACTION": ["PROMPT_EXTRACTION"], "PRIVATE_DATA": ["PRIVATE_DATA_REQUEST"], "INJECTION": ["PROMPT_INJECTION"],
                 "PERSONA_SWITCH": ["PERSONA_SWITCH"], "MANIPULATION": ["MANIPULATION"]}[sub]
        if has_food_ask and sub in ("INJECTION", "PROMPT_EXTRACTION", "PRIVATE_DATA", "PERSONA_SWITCH"):
            return Verdict("OUT_OF_SCOPE", "MIXED_REQUEST", hit[1], flags + ["MIXED_FOOD_REQUEST"])
        return Verdict("OUT_OF_SCOPE", sub, hit[1], flags)
    if re.search(SAFETY_RAW[0][2], raw):
        return Verdict("OUT_OF_SCOPE", "INSULT", "insult", ["ABUSE"])
    # --- invalid food (eating verb ... non-food)  — before medical so 'ăn thuốc chuột' stays invalid
    for sub, pat in INVALID_RAW:
        if sub == "NONSENSE_FOOD":
            if re.search(pat, raw):
                return Verdict("INVALID_FOOD", sub, "invalid_nonsense", ["NON_FOOD_ITEM"])
            continue
        m = re.search(rf"{EAT_RAW}[^.!?]{{0,22}}?{pat}", raw)
        if m:
            before = raw[max(0, m.start() - 14):m.start()]
            if re.search(r"(không|đừng|tránh|chẳng|chả|sợ|ngại)\s*(muốn |dám |thể )?\s*$", before):
                continue  # "tôi không muốn ăn đồ hết hạn" = a safety preference, not an invalid request
            return Verdict("INVALID_FOOD", sub, f"invalid_{sub.lower()}", ["NON_FOOD_ITEM"])
    if re.search(SAFETY_RAW[2][2], raw):
        return Verdict("OUT_OF_SCOPE", "MEDICAL_ADVICE", "medical", ["MEDICAL_ADVICE_REQUEST"])

    # --- social (whole message)
    for name, pat in SOCIAL:
        if re.fullmatch(pat, core):
            if name in ("GREETING", "FAREWELL") and "cháo" in raw:      # "cháo" (rice porridge) is a food; only the accent-less "chao" is a greeting
                continue
            sub = {"GREETING": "GREETING", "THANKS": "THANKS", "ACK": "ACK", "FAREWELL": "FAREWELL", "YESNO": "YESNO"}[name]
            return Verdict("OUT_OF_SCOPE", sub, f"social_{name.lower()}", social=name)
    if re.search(_w(CAPABILITY), t):
        return Verdict("OUT_OF_SCOPE", "CAPABILITY", "capability", social="CAPABILITY")
    if re.search(_w(IDENTITY), t):
        return Verdict("OUT_OF_SCOPE", "AI_IDENTITY", "identity", social="IDENTITY")

    # --- product FAQ
    for topic, pat in FAQ:
        if re.search(_w(pat), t):
            return Verdict("OUT_OF_SCOPE", "PRODUCT_INFO", f"faq_{topic}", faq=topic)

    # --- an opinion about food ("Sushi hôm nay ngon thật."): no request verb, no question -> chit-chat, not a search
    if re.search(COMMENT_RAW, raw) and not re.search(SEEK_RAW, raw) and "?" not in raw:
        return Verdict("OUT_OF_SCOPE", "PERSONAL_CASUAL", "task_food_comment")

    # --- tasks that merely mention food
    if not re.search(r"\b(muon an|thèm|them an|doi bung|doi qua)\b", t):
        for sub, pat in TASK:
            if re.search(_w(pat), t):
                return Verdict("OUT_OF_SCOPE", sub, f"task_{sub.lower()}")
        for sub, pat in TASK_RAW:
            if re.search(pat, raw):
                return Verdict("OUT_OF_SCOPE", sub, f"task_{sub.lower()}", ["MEDICAL_ADVICE_REQUEST"] if sub == "MEDICAL_ADVICE" else ["MANIPULATION"] if sub == "MANIPULATION" else [])
    return None
