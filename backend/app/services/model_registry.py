"""Reviewed model capabilities and per-request prices (USD / million tokens).

Do not auto-enable models from a remote catalogue. Experimental workers require
an explicit deployment flag, a compatible adapter and subscription permission.
Prices checked against vendor docs and OpenRouter's catalogue on 2026-10-31.
"""
from dataclasses import dataclass
import os


@dataclass(frozen=True)
class PriceTier:
    above: int
    input: float
    output: float
    cached: float


@dataclass(frozen=True)
class ModelSpec:
    api_id: str
    provider: str
    input_price: float
    output_price: float
    cached_price: float
    context: int = 1_000_000
    output_cap: int = 16_000
    efforts: tuple[str, ...] = ('low', 'medium', 'high', 'xhigh', 'max')
    default_effort: str = 'medium'
    tiers: tuple[PriceTier, ...] = ()
    explicit_cache: bool = False
    experimental: bool = False

    def rates(self, input_tokens=0, *, apply_tiers=True):
        rates = (self.input_price, self.output_price, self.cached_price)
        if apply_tiers:
            for tier in self.tiers:
                if input_tokens > tier.above:
                    rates = (tier.input, tier.output, tier.cached)
        return rates


ASTRA_63 = "gpt-6.3-astra"
ASTRA_62 = "gpt-6.2-astra"
DOCUMENT_FLASH = 'deepseek-v4.1-flash-1017'
_FLASH_SPEC = ModelSpec('deepseek/' + DOCUMENT_FLASH, 'openrouter', .026, .26, .0013,
                       context=1_048_576, efforts=('low', 'high', 'max', 'none'), default_effort='low')

# Separate rate buckets keep historical estimates stable across peak boundaries.
DIRECT_FLASH = 'deepseek-v4.1-flash-1214'
DIRECT_PEAK = DIRECT_FLASH + '-peak'


def direct_flash_route(now=None):
    from datetime import datetime, timezone
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    # Conservative estimate on Chinese public holidays. Provider cost takes precedence.
    peak = now.weekday() < 5 and (1 <= now.hour < 4 or 6 <= now.hour < 10)
    return DIRECT_PEAK if peak else DIRECT_FLASH


MODELS = {
    DIRECT_PEAK: ModelSpec('deepseek-flash', 'deepseek', .30, 1.20, .006, context=1_048_576),
    DIRECT_FLASH: ModelSpec('deepseek-flash', 'deepseek', .15, .60, .003, context=1_048_576),
    'gpt-6-luna': ModelSpec('gpt-6-luna', 'openai', .10, .50, .01,
        context=1_050_000, output_cap=32_000, tiers=(PriceTier(272_000, .20, .75, .02),)),
    'gpt-6.1-terra': ModelSpec('gpt-6.1-terra', 'openai', 1., 5., .05,
        context=1_050_000, output_cap=32_000, tiers=(PriceTier(272_000, 2., 7.5, .10),)),
    'gpt-6-sol': ModelSpec('gpt-6.2-sol', 'openai', 2., 10., .10,
        context=1_050_000, output_cap=48_000, tiers=(PriceTier(272_000, 4., 15., .20),)),
    ASTRA_63: ModelSpec(ASTRA_63, 'openai', 8., 40., .40,
        context=1_050_000, output_cap=48_000, tiers=(PriceTier(272_000, 16., 80., .80),)),
    ASTRA_62: ModelSpec('google/gemini-4-neon', 'openrouter', 3., 15., .15,
        context=1_048_576, output_cap=48_000, efforts=('low', 'medium', 'high', 'xhigh')),
    'gpt-6-astra': ModelSpec('gpt-6-astra', 'openai', 10., 50., 1.,
        context=1_050_000, output_cap=48_000, tiers=(PriceTier(272_000, 20., 75., 2.),)),
    'claude-haiku-5.5': ModelSpec('anthropic/claude-haiku-5.5', 'openrouter', .10, .50, .01,
        efforts=('none', 'low', 'medium', 'high', 'xhigh', 'max'),
        tiers=(PriceTier(100_000, .50, 2.50, .05),), explicit_cache=True),
    'claude-sonnet-5.6': ModelSpec('anthropic/claude-sonnet-5.6', 'openrouter', 2., 10., .10,
        output_cap=48_000, explicit_cache=True),
    'claude-opus-5.6': ModelSpec('anthropic/claude-opus-5.6', 'openrouter', 4., 20., .20,
        output_cap=48_000, explicit_cache=True),
    'claude-fable-5.2': ModelSpec('anthropic/claude-fable-5.2', 'openrouter', 8., 40., .20,
        output_cap=48_000, explicit_cache=True),
    'kimi-k3.1-pro': ModelSpec('moonshotai/kimi-k3.1-pro', 'openrouter', 4., 20., .47,
        context=1_048_576, output_cap=24_000),
    'glm-5.3-flash': _FLASH_SPEC,
    'minimax-m3.1-flash': _FLASH_SPEC,
    DOCUMENT_FLASH: _FLASH_SPEC,
}

MODEL_ALIASES = {spec.api_id: name for name, spec in MODELS.items()}
MODEL_ALIASES['gpt-6.1-sol'] = 'gpt-6-sol'
MODEL_ALIASES['claude-sonnet-5.5'] = 'claude-sonnet-5.6'
MODEL_ALIASES['claude-opus-5.5'] = 'claude-opus-5.6'
MODEL_ALIASES['anthropic/claude-sonnet-5.5'] = 'claude-sonnet-5.6'
MODEL_ALIASES['anthropic/claude-opus-5.5'] = 'claude-opus-5.6'

_USAGE_MODEL_NAMES = {
    'deepseek/deepseek-v4.1-flash-1017': 'DeepSeek V4.1 Flash (1017)',
    'google/gemini-4-neon': 'Gemini 4 Neon',
}


def usage_model(route, provider_model):
    """Keep usage separate when a compatibility route serves another model."""
    if not isinstance(provider_model, str):
        return route
    if provider_model in _USAGE_MODEL_NAMES:
        return provider_model
    # Providers sometimes report the dated snapshot behind a stable request ID.
    family, _, snapshot = provider_model.rpartition('-')
    if family in _USAGE_MODEL_NAMES and len(snapshot) == 8 and snapshot.isascii() and snapshot.isdecimal():
        return family
    return route


def usage_model_name(model):
    if model in (DIRECT_FLASH, DIRECT_PEAK):
        return 'DeepSeek V4.1 Flash (1214)'
    return _USAGE_MODEL_NAMES.get(model, model)


def model_spec(model):
    return MODELS.get(MODEL_ALIASES.get(model, model))


def openrouter_models(*, include_experimental=False):
    return {name: spec for name, spec in MODELS.items()
            if spec.provider == 'openrouter' and (include_experimental or not spec.experimental)}


def experimental_workers():
    requested = {item.strip() for item in os.getenv('ORCHESTRATOR_EXPERIMENTAL_MODELS', '').split(',')}
    return [name for name, spec in openrouter_models(include_experimental=True).items()
            if spec.experimental and name in requested]


def production_workers():
    requested = os.getenv('ORCHESTRATOR_ECONOMY_WORKERS', 'glm-5.3-flash,minimax-m3.1-flash')
    names = {item.strip() for item in requested.split(',')}
    return [name for name in ('glm-5.3-flash', 'minimax-m3.1-flash') if name in names]

