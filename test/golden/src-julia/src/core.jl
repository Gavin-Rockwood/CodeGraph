"""
    height(c, t)

Water height from one constituent at time `t` in hours.

# Arguments
- `c`: the constituent
- `t`: hours since the epoch
"""
height(c::Constituent, t::Real) = c.amplitude * cosd(c.speed * t - c.phase)

"""
    height(s, t)

Total water height at a station.
"""
function height(s::Station, t::Real)
    total = s.datum
    for c in s.constituents
        total += height(c, t)
    end
    return total
end

@inline clamp01(x) = max(0.0, min(1.0, x))

function predict!(out::Series, s::Station, times::AbstractVector{T}; unit::Unit = meters) where {T<:Real}
    @assert length(out) == length(times)
    for (i, t) in enumerate(times)
        out[i] = height(s, t)
    end
    if unit == feet
        out .*= 3.28084
    end
    out
end

"""
Least squares fit of amplitudes.

# Throws
- `ArgumentError`
"""
function fit(times::Series, heights::Series, speeds::Float64...; datum = 0.0)
    isempty(speeds) && throw(ArgumentError("no speeds"))
    A = design(times, speeds)
    x = A \ (heights .- datum)
    return x, norm(A * x .- heights)
end

function design(times, speeds)
    n = length(times)
    A = zeros(n, 2 * length(speeds))
    for (j, w) in enumerate(speeds)
        A[:, 2j-1] = cosd.(w .* times)
        A[:, 2j] = sind.(w .* times)
    end
    A
end

function highest(s::Station, times::Series; kwargs...)::Float64
    out = similar(times)
    predict!(out, s, times; kwargs...)
    maximum(out)
end

Base.length(s::Station) = length(s.constituents)
