"""
Amplitude and phase from the two fitted components.
"""
function amplitude(a::T, b::T)::Tuple{T,T} where T<:AbstractFloat
    hypot(a, b), atand(b, a)
end

amplitude(c::Constituent) = c.amplitude

macro twice(x)
    :($x; $x)
end

function strongest(list::Vector{<:Constituent})
    best = nothing
    while !isempty(list)
        c = pop!(list)
        if best === nothing || amplitude(c) > amplitude(best)
            best = c
        end
    end
    return best
end
